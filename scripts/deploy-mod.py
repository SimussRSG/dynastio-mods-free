#!/usr/bin/env python3
"""Zero-dependency installer/manager for Dynast.io 1.4.x Free Rhai mod packages."""
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
PACKAGES_DIR = REPO_ROOT / "packages"
BRIDGE_DIR = REPO_ROOT / "bridge"
TARGET_MODS_DIR = Path(os.environ.get("DYNASTIO_MODS_DIR", "/root/dyn_private/mods"))
SERVER_JSON = Path(os.environ.get("DYNASTIO_SERVER_JSON", "/root/dyn_private/settings/server.json"))
SKIP_RESTART = os.environ.get("DYNASTIO_SKIP_RESTART", "0") == "1"

KNOWN_MODS = [
    "global-chat",
    "welcome-banner",
    "auto-tips",
    "anti-spam",
    "day-night-info",
    "pvp-killfeed",
    "clan-wars",
    "vip-kits",
    "anti-exploit",
    "event-drop",
]


def read_manifest_id(mod_dir: Path) -> str:
    toml_path = mod_dir / "mod.toml"
    text = toml_path.read_text(encoding="utf-8")
    m = re.search(r'^\s*id\s*=\s*"([^"]+)"', text, flags=re.MULTILINE)
    if not m:
        raise RuntimeError(f"Could not find id in {toml_path}")
    return m.group(1).strip()


def update_server_json(add_ids=None, remove_ids=None):
    add_ids = add_ids or []
    remove_ids = set(remove_ids or [])
    if not SERVER_JSON.is_file():
        return []
    doc = json.loads(SERVER_JSON.read_text(encoding="utf-8-sig"))
    mods_cfg = doc.get("mods")
    if not isinstance(mods_cfg, dict):
        mods_cfg = {}
        doc["mods"] = mods_cfg
    enabled = mods_cfg.get("enabled")
    if not isinstance(enabled, list):
        enabled = []
    enabled = [x for x in enabled if x not in remove_ids]
    for mid in add_ids:
        if mid not in enabled:
            enabled.append(mid)
    mods_cfg["enabled"] = enabled
    mods_cfg.setdefault("state_root", "state/mods")
    SERVER_JSON.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return enabled


def setup_systemd_service(name: str, description: str, script_path: Path, env_file: str = ""):
    if not Path("/etc/systemd/system").is_dir():
        return
    unit_path = Path(f"/etc/systemd/system/{name}.service")
    env_line = f"EnvironmentFile=-{env_file}\n" if env_file else ""
    unit = (
        f"[Unit]\n"
        f"Description={description}\n"
        f"After=network-online.target docker.service\n"
        f"Wants=network-online.target\n\n"
        f"[Service]\n"
        f"Type=simple\n"
        f"{env_line}"
        f"ExecStart=/usr/bin/python3 -u {script_path}\n"
        f"Restart=on-failure\n"
        f"RestartSec=3\n\n"
        f"[Install]\n"
        f"WantedBy=multi-user.target\n"
    )
    unit_path.write_text(unit, encoding="utf-8")
    subprocess.run(["systemctl", "daemon-reload"], check=False)
    subprocess.run(["systemctl", "enable", "--now", f"{name}.service"], check=False)
    subprocess.run(["systemctl", "restart", f"{name}.service"], check=False)


def ensure_global_chat_env():
    env_path = Path("/etc/dynastio/global-chat.env")
    if env_path.is_file():
        return
    env_path.parent.mkdir(parents=True, exist_ok=True)
    env_path.write_text(
        "# Global Chat Bridge Configuration\n"
        "GLOBAL_CHAT_PREFIX_ONLY=1\n"
        "DISCORD_WEBHOOK_URL=\n"
        "DISCORD_BOT_TOKEN=\n"
        "DISCORD_CHAT_CHANNEL_ID=\n",
        encoding="utf-8",
    )
    try:
        os.chmod(env_path, 0o600)
    except OSError:
        pass


def restart_dynastio():
    if SKIP_RESTART:
        return
    if shutil.which("docker"):
        res = subprocess.run(["docker", "ps", "-q", "-f", "name=^/dynastio$"], capture_output=True, text=True)
        if res.stdout.strip():
            subprocess.run(["docker", "restart", "dynastio"], check=False)


def install_mods(mod_ids):
    TARGET_MODS_DIR.mkdir(parents=True, exist_ok=True)
    added_manifest_ids = []
    need_global_chat = False
    need_mods_daemon = False

    for mod_id in mod_ids:
        src = PACKAGES_DIR / mod_id
        if not src.is_dir():
            raise RuntimeError(f"Unknown free mod package: {mod_id}")
        manifest_id = read_manifest_id(src)
        dst = TARGET_MODS_DIR / mod_id
        if dst.exists():
            shutil.rmtree(dst)
        shutil.copytree(src, dst)
        added_manifest_ids.append(manifest_id)
        if mod_id == "global-chat":
            need_global_chat = True
        else:
            need_mods_daemon = True

    enabled = update_server_json(add_ids=added_manifest_ids)

    if need_global_chat:
        ensure_global_chat_env()
        setup_systemd_service(
            "dynastio-global-chat",
            "Dynast.io Global Chat Bridge",
            BRIDGE_DIR / "global_chat_bridge.py",
            "/etc/dynastio/global-chat.env",
        )
    if need_mods_daemon:
        setup_systemd_service(
            "dynastio-mods-daemon",
            "Dynast.io Free Mods Companion Daemon",
            BRIDGE_DIR / "mods_daemon.py",
        )

    restart_dynastio()
    return {"ok": True, "action": "install", "mods": mod_ids, "manifest_ids": added_manifest_ids, "enabled": enabled}


def remove_mods(mod_ids):
    removed_manifest_ids = []
    for mod_id in mod_ids:
        src = PACKAGES_DIR / mod_id
        if src.is_dir():
            removed_manifest_ids.append(read_manifest_id(src))
        dst = TARGET_MODS_DIR / mod_id
        if dst.exists():
            shutil.rmtree(dst)

    enabled = update_server_json(remove_ids=removed_manifest_ids)
    if "global-chat" in mod_ids and Path("/etc/systemd/system/dynastio-global-chat.service").is_file():
        subprocess.run(["systemctl", "disable", "--now", "dynastio-global-chat.service"], check=False)

    restart_dynastio()
    return {"ok": True, "action": "remove", "mods": mod_ids, "removed_manifest_ids": removed_manifest_ids, "enabled": enabled}


def main():
    args = sys.argv[1:]
    if not args or args[0] in ("-h", "--help"):
        print("Usage: deploy-mod.py <install|remove|list> [mod-id|all]")
        return
    cmd = args[0]
    if cmd == "list":
        out = []
        for mid in KNOWN_MODS:
            src = PACKAGES_DIR / mid
            out.append({
                "id": mid,
                "manifest_id": read_manifest_id(src),
                "installed": (TARGET_MODS_DIR / mid / "mod.toml").is_file(),
            })
        print(json.dumps({"ok": True, "mods": out}, ensure_ascii=False, indent=2))
        return

    target = args[1] if len(args) > 1 else "all"
    targets = KNOWN_MODS if target == "all" else [target]
    if cmd == "install":
        res = install_mods(targets)
    elif cmd == "remove":
        res = remove_mods(targets)
    else:
        raise RuntimeError(f"Unknown command: {cmd}")
    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
