#!/usr/bin/env python3
"""Companion daemon for Free Dynast.io mods (welcome-banner, auto-tips, anti-spam, day-night-info)."""
import base64
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

SERVER_JSON = Path(os.environ.get("DYNASTIO_SERVER_JSON", "/root/dyn_private/settings/server.json"))
API_ENV = Path(os.environ.get("DYNASTIO_API_ENV", "/etc/dynastio/server-api.env"))
CFG_JSON = Path(os.environ.get("MODS_FREE_CFG", "/etc/dynastio/mods-free.json"))

DEFAULT_CFG = {
    "welcome_message": "Добро пожаловать на сервер, {nickname}! Введите !kit для стартового набора.",
    "tips_interval_sec": 300,
    "tips": [
        "[Совет] Напишите !kit в чат, чтобы получить стартовые ресурсы.",
        "[Совет] Используйте точку (.) перед сообщением для глобального чата.",
        "[Совет] Стройте базу вместе с друзьями и укрепляйте стены на ночь."
    ],
    "antispam_window_sec": 10,
    "antispam_max_msgs": 5,
    "day_night_cycle_sec": 1200
}


def load_env(path: Path) -> dict:
    data = {}
    if not path.is_file():
        return data
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.strip().strip("'\"")
        data[k.strip()] = v
    return data


def load_cfg() -> dict:
    if not CFG_JSON.is_file():
        try:
            CFG_JSON.parent.mkdir(parents=True, exist_ok=True)
            CFG_JSON.write_text(json.dumps(DEFAULT_CFG, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        except OSError:
            return dict(DEFAULT_CFG)
    try:
        raw = json.loads(CFG_JSON.read_text(encoding="utf-8"))
        merged = dict(DEFAULT_CFG)
        merged.update(raw)
        return merged
    except Exception:
        return dict(DEFAULT_CFG)


def get_server_info():
    api_url = load_env(API_ENV).get("DYNASTIO_API_URL", "http://127.0.0.1:8080").rstrip("/")
    password = ""
    secret = ""
    enabled_mods = set()
    if SERVER_JSON.is_file():
        try:
            doc = json.loads(SERVER_JSON.read_text(encoding="utf-8-sig"))
            srv = doc.get("server", {})
            password = str(srv.get("password") or "").strip()
            secret = str(srv.get("auth_secret") or "").strip()
            mods = doc.get("mods", {})
            if isinstance(mods, dict) and isinstance(mods.get("enabled"), list):
                enabled_mods = set(str(x) for x in mods["enabled"])
        except Exception:
            pass
    return api_url, password, secret, enabled_mods


def api_headers(password: str) -> dict:
    h = {"Accept": "application/json", "User-Agent": "DynastioModsDaemon/1.0"}
    if password:
        tok = base64.b64encode(f"admin:{password}".encode("utf-8")).decode("ascii")
        h["Authorization"] = f"Basic {tok}"
    return h


def get_json(api_url: str, password: str, path: str):
    req = urllib.request.Request(f"{api_url}{path}", headers=api_headers(password))
    with urllib.request.urlopen(req, timeout=5) as resp:
        return json.loads(resp.read().decode("utf-8"))


def send_sysmsg(api_url: str, password: str, secret: str, text: str):
    body = urllib.parse.urlencode({"secret": secret, "command": f"sysmsg {text[:240]}"}).encode("utf-8")
    req = urllib.request.Request(f"{api_url}/cmd", data=body, headers=api_headers(password), method="POST")
    with urllib.request.urlopen(req, timeout=5):
        pass


def main():
    greeted_uids = set()
    tip_index = 0
    last_tip_at = time.monotonic()
    last_phase = None
    cycle_start = time.monotonic()
    chat_cursor = 0
    chat_initialized = False
    spam_log = {}

    print("[mods-daemon] Started", flush=True)
    while True:
        try:
            api_url, password, secret, enabled = get_server_info()
            cfg = load_cfg()
            now = time.monotonic()

            if "simuss:welcome" in enabled:
                try:
                    comp = urllib.parse.quote("simuss:welcome:WelcomedPlayer")
                    ent = get_json(api_url, password, f"/mods/entities?components={comp}&limit=200")
                    for item in ent.get("entities", []):
                        eobj = item.get("entity") or item
                        key = f"{eobj.get('index')}/{eobj.get('generation')}"
                        detail = get_json(api_url, password, f"/mods/entity/{key}")
                        fields = detail.get("components", {}).get("simuss:welcome:WelcomedPlayer", {})
                        uid = str(fields.get("uid") or "")
                        nick = str(fields.get("nickname") or "Игрок")
                        if uid and uid not in greeted_uids:
                            greeted_uids.add(uid)
                            msg = str(cfg["welcome_message"]).replace("{nickname}", nick)
                            send_sysmsg(api_url, password, secret, msg)
                except Exception:
                    pass

            if "simuss:autotips" in enabled:
                interval = max(30, int(cfg.get("tips_interval_sec", 300)))
                tips = cfg.get("tips") or DEFAULT_CFG["tips"]
                if tips and (now - last_tip_at) >= interval:
                    last_tip_at = now
                    send_sysmsg(api_url, password, secret, str(tips[tip_index % len(tips)]))
                    tip_index += 1

            if "simuss:antispam" in enabled:
                try:
                    ev_resp = get_json(api_url, password, f"/mods/events?kind=chat&after={chat_cursor}&limit=100")
                    events = ev_resp.get("entries") or ev_resp.get("events") or []
                    if not chat_initialized:
                        if events:
                            chat_cursor = max(int(e.get("sequence", 0)) for e in events)
                        chat_initialized = True
                    else:
                        win = float(cfg.get("antispam_window_sec", 10))
                        mx = int(cfg.get("antispam_max_msgs", 5))
                        for ev in events:
                            seq = int(ev.get("sequence", 0))
                            if seq > chat_cursor:
                                chat_cursor = seq
                            payload = ev.get("payload") if isinstance(ev.get("payload"), dict) else ev
                            sp = payload.get("speaker") or {}
                            key = f"{sp.get('index')}/{sp.get('generation')}"
                            hist = [t for t in spam_log.get(key, []) if now - t <= win]
                            hist.append(now)
                            spam_log[key] = hist
                            if len(hist) == mx + 1:
                                send_sysmsg(api_url, password, secret, "[Анти-спам] Пожалуйста, не флудите в чат!")
                except Exception:
                    pass

            if "simuss:daynight" in enabled:
                cycle = max(120, int(cfg.get("day_night_cycle_sec", 1200)))
                pos = (now - cycle_start) % cycle
                ratio = pos / cycle
                if ratio < 0.10:
                    phase, label = "dawn", "[Мир] Наступает рассвет!"
                elif ratio < 0.55:
                    phase, label = "day", "[Мир] Наступил день — время собирать ресурсы."
                elif ratio < 0.65:
                    phase, label = "dusk", "[Мир] Смеркается — скоро выйдут ночные монстры!"
                else:
                    phase, label = "night", "[Мир] Наступила ночь! Берегите базу."
                if last_phase is not None and phase != last_phase:
                    send_sysmsg(api_url, password, secret, label)
                last_phase = phase

        except urllib.error.URLError:
            time.sleep(3.0)
        except Exception as exc:
            print(f"[mods-daemon] Error: {exc}", flush=True)
            time.sleep(3.0)

        time.sleep(2.0)


if __name__ == "__main__":
    main()
