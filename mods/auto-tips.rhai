// auto-tips.rhai
// Broadcasts periodic helpful gameplay tips to all connected players.
// Category: gameplay | Edition: free | Min Server Version: 1.4.0

const TIP_INTERVAL_TICKS = 6000;
const TIPS = [
    "[Tip] Build a campfire before nightfall to keep warm and ward off darkness.",
    "[Tip] Upgrade wooden walls to stone early to protect your base from raids.",
    "[Tip] Team up with friends using /team to share doors and chests safely.",
    "[Tip] Craft a backpack as soon as possible to expand your inventory slots.",
    "[Tip] Keep bandages and cooked food in your hotbar before exploring caves."
];

let tip_state = #{
    tick_counter: 0,
    next_index: 0
};

fn on_server_tick(state) {
    tip_state.tick_counter += 1;
    if tip_state.tick_counter >= TIP_INTERVAL_TICKS {
        tip_state.tick_counter = 0;
        let msg = TIPS[tip_state.next_index];
        broadcast_chat(msg);
        tip_state.next_index = (tip_state.next_index + 1) % TIPS.len();
    }
}
