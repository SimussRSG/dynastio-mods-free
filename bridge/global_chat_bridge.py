#!/usr/bin/env python3
"""Lightweight zero-dependency Dynast.io <-> Discord Global Chat Bridge."""
import base64
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

SERVER_JSON = Path(os.environ.get("DYNASTIO_SERVER_JSON", "/root/dyn_private/settings/server.json"))
API_ENV = Path(os.environ.get("DYNASTIO_API_ENV", "/etc/dynastio/server-api.env"))
CHAT_ENV = Path(os.environ.get("GLOBAL_CHAT_ENV", "/etc/dynastio/global-chat.env"))
COMPONENT = "simuss:globalchat:ChatPlayer"
POLL_INTERVAL = 0.25
FLOOD_WINDOW = 10.0
FLOOD_MAX = 4
MUTE_SECONDS = 60.0


def load_env(path: Path) -> dict:
    data = {}
    if not path.is_file():
        return data
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.strip()
        if len(v) >= 2 and ((v[0] == "'" and v[-1] == "'") or (v[0] == '"' and v[-1] == '"')):
            v = v[1:-1]
        data[k.strip()] = v
    return data


def sanitize_text(text: str, limit: int = 220) -> str:
    text = re.sub(r"@(everyone|here)", "@\u200b\\1", str(text), flags=re.IGNORECASE)
    text = text.replace("\r", " ").replace("\n", " ").strip()
    return text[:limit]


class GameApi:
    def __init__(self):
        self.api_url = "http://127.0.0.1:8080"
        self.password = ""
        self.auth_secret = ""
        self.reload_credentials()

    def reload_credentials(self):
        env = load_env(API_ENV)
        if env.get("DYNASTIO_API_URL"):
            self.api_url = env["DYNASTIO_API_URL"].rstrip("/")
        if SERVER_JSON.is_file():
            try:
                srv = json.loads(SERVER_JSON.read_text(encoding="utf-8-sig")).get("server", {})
                self.password = str(srv.get("password") or "").strip()
                self.auth_secret = str(srv.get("auth_secret") or "").strip()
            except Exception:
                pass

    def _headers(self) -> dict:
        h = {"Accept": "application/json", "User-Agent": "DynastioGlobalChat/1.0"}
        if self.password:
            tok = base64.b64encode(f"admin:{self.password}".encode("utf-8")).decode("ascii")
            h["Authorization"] = f"Basic {tok}"
        return h

    def get_json(self, path: str):
        req = urllib.request.Request(f"{self.api_url}{path}", headers=self._headers())
        with urllib.request.urlopen(req, timeout=5) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def send_sysmsg(self, message: str) -> bool:
        body = urllib.parse.urlencode({
            "secret": self.auth_secret,
            "command": f"sysmsg {sanitize_text(message, 240)}",
        }).encode("utf-8")
        req = urllib.request.Request(f"{self.api_url}/cmd", data=body, headers=self._headers(), method="POST")
        with urllib.request.urlopen(req, timeout=5) as resp:
            return 200 <= resp.status < 300


def post_discord_webhook(webhook_url: str, author: str, text: str):
    if not webhook_url:
        return
    payload = json.dumps({
        "content": f"**{sanitize_text(author, 64)}**: {sanitize_text(text, 300)}",
        "allowed_mentions": {"parse": []},
    }).encode("utf-8")
    req = urllib.request.Request(
        webhook_url,
        data=payload,
        headers={"Content-Type": "application/json", "User-Agent": "DynastioGlobalChat/1.0"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5):
        pass


def post_discord_channel_message(bot_token: str, channel_id: str, author: str, text: str):
    if not bot_token or not channel_id:
        return
    payload = json.dumps({
        "content": f"**{sanitize_text(author, 64)}**: {sanitize_text(text, 300)}",
        "allowed_mentions": {"parse": []},
    }).encode("utf-8")
    req = urllib.request.Request(
        f"https://discord.com/api/v10/channels/{channel_id}/messages",
        data=payload,
        headers={
            "Authorization": f"Bot {bot_token}",
            "Content-Type": "application/json",
            "User-Agent": "DynastioGlobalChat/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5):
        pass


def fetch_discord_messages(bot_token: str, channel_id: str, after_id: str = ""):
    if not bot_token or not channel_id:
        return []
    qs = f"?after={urllib.parse.quote(after_id)}&limit=10" if after_id else "?limit=1"
    url = f"https://discord.com/api/v10/channels/{channel_id}/messages{qs}"
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bot {bot_token}",
            "User-Agent": "DynastioGlobalChat/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main():
    api = GameApi()
    cursor = 0
    initialized = False
    players = {}
    last_players_poll = 0.0
    last_discord_poll = 0.0
    last_discord_msg_id = ""
    flood_tracker = {}
    muted_until = {}

    print("[global-chat] Bridge started", flush=True)
    while True:
        try:
            cfg = load_env(CHAT_ENV)
            prefix_only = cfg.get("GLOBAL_CHAT_PREFIX_ONLY", "1") != "0"
            webhook_url = cfg.get("DISCORD_WEBHOOK_URL", "").strip()
            bot_token = cfg.get("DISCORD_BOT_TOKEN", "").strip()
            channel_id = cfg.get("DISCORD_CHAT_CHANNEL_ID", "").strip()

            now = time.monotonic()

            if now - last_players_poll >= 3.0:
                last_players_poll = now
                api.reload_credentials()
                try:
                    ent = api.get_json(f"/mods/entities?components={urllib.parse.quote(COMPONENT)}&limit=200")
                    for item in ent.get("entities", []):
                        eobj = item.get("entity") or item
                        key = f"{eobj.get('index')}/{eobj.get('generation')}"
                        detail = api.get_json(f"/mods/entity/{key}")
                        fields = detail.get("components", {}).get(COMPONENT, {})
                        if fields.get("nickname") or fields.get("uid"):
                            players[key] = fields
                except Exception:
                    pass

            events_resp = api.get_json(f"/mods/events?kind=chat&after={cursor}&limit=100")
            events = events_resp.get("entries") or events_resp.get("events") or []
            if not initialized:
                if events:
                    cursor = max(int(e.get("sequence", 0)) for e in events)
                initialized = True
            else:
                for ev in events:
                    seq = int(ev.get("sequence", 0))
                    if seq > cursor:
                        cursor = seq
                    payload = ev.get("payload") if isinstance(ev.get("payload"), dict) else ev
                    raw_text = str(payload.get("text") or "").strip()
                    if not raw_text:
                        continue
                    if prefix_only:
                        if not (raw_text.startswith(".") or raw_text.startswith("!")):
                            continue
                        if raw_text.lower() in ("!kit", "!buildkit", "!pvpkit", "!vipkit", "!help", "!tips"):
                            continue
                        msg_text = raw_text[1:].strip()
                    else:
                        msg_text = raw_text
                    if not msg_text:
                        continue

                    speaker = payload.get("speaker") or {}
                    skey = f"{speaker.get('index')}/{speaker.get('generation')}"
                    info = players.get(skey)
                    if not info and speaker.get("index") is not None:
                        try:
                            detail = api.get_json(f"/mods/entity/{skey}")
                            comps = detail.get("components", {})
                            info = comps.get(COMPONENT) or {}
                            if not info.get("nickname"):
                                auth = comps.get("Authentication") or {}
                                info = {"nickname": auth.get("gameplay_nickname") or "Player", "uid": auth.get("user") or skey}
                            players[skey] = info
                        except Exception:
                            info = {}
                    info = info or {}
                    uid = str(info.get("uid") or skey)
                    nick = str(info.get("nickname") or "Player")

                    if muted_until.get(uid, 0) > now:
                        continue
                    hist = [t for t in flood_tracker.get(uid, []) if now - t <= FLOOD_WINDOW]
                    hist.append(now)
                    flood_tracker[uid] = hist
                    if len(hist) > FLOOD_MAX:
                        muted_until[uid] = now + MUTE_SECONDS
                        try:
                            api.send_sysmsg(f"[Global] {nick} получил мут на {int(MUTE_SECONDS)}с за флуд.")
                        except Exception:
                            pass
                        continue

                    api.send_sysmsg(f"[Global] {nick}: {msg_text}")
                    print(f"[global-chat] Game->All: {nick}: {msg_text}", flush=True)
                    if webhook_url:
                        try:
                            post_discord_webhook(webhook_url, nick, msg_text)
                        except Exception as exc:
                            print(f"[global-chat] Webhook error: {exc}", flush=True)
                    elif bot_token and channel_id:
                        try:
                            post_discord_channel_message(bot_token, channel_id, nick, msg_text)
                        except Exception as exc:
                            print(f"[global-chat] Discord channel post error: {exc}", flush=True)

            if bot_token and channel_id and (now - last_discord_poll >= 2.0):
                last_discord_poll = now
                try:
                    msgs = fetch_discord_messages(bot_token, channel_id, last_discord_msg_id)
                    if not last_discord_msg_id and msgs:
                        last_discord_msg_id = str(msgs[0].get("id", ""))
                    elif msgs:
                        for m in reversed(msgs):
                            mid = str(m.get("id", ""))
                            if mid:
                                last_discord_msg_id = mid
                            author_obj = m.get("author") or {}
                            if author_obj.get("bot"):
                                continue
                            content = str(m.get("content") or "").strip()
                            if not content:
                                continue
                            author = author_obj.get("global_name") or author_obj.get("username") or "Discord"
                            api.send_sysmsg(f"[Discord] {author}: {content}")
                            print(f"[global-chat] Discord->Game: {author}: {content}", flush=True)
                except Exception as exc:
                    print(f"[global-chat] Discord poll error: {exc}", flush=True)

        except urllib.error.URLError:
            time.sleep(2.0)
        except Exception as exc:
            print(f"[global-chat] Loop error: {exc}", flush=True)
            time.sleep(2.0)

        time.sleep(POLL_INTERVAL)


if __name__ == "__main__":
    main()
