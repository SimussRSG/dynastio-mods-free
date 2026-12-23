// anti-spam.rhai
// Basic chat rate-limiter that throttles players sending messages too rapidly.
// Category: moderation | Edition: free | Min Server Version: 1.4.1

const MAX_MESSAGES_PER_WINDOW = 4;
const WINDOW_MS = 5000;
const COOLDOWN_MS = 10000;

let player_history = #{};
let muted_until = #{};

fn on_player_chat(player, message, now_ms) {
    let pid = player.id.to_string();

    if pid in muted_until && now_ms < muted_until[pid] {
        let remaining_sec = ((muted_until[pid] - now_ms) / 1000) + 1;
        send_chat(player.id, "[Anti-Spam] Slow down! You can chat again in " + remaining_sec + "s.");
        return false;
    }

    let timestamps = if pid in player_history { player_history[pid] } else { [] };
    let recent = [];
    for ts in timestamps {
        if now_ms - ts <= WINDOW_MS {
            recent.push(ts);
        }
    }
    recent.push(now_ms);
    player_history[pid] = recent;

    if recent.len() > MAX_MESSAGES_PER_WINDOW {
        muted_until[pid] = now_ms + COOLDOWN_MS;
        send_chat(player.id, "[Anti-Spam] Too many messages. Chat muted for 10 seconds.");
        return false;
    }

    true
}
