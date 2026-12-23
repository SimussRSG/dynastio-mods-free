// day-night-info.rhai
// Announces dawn, dusk, and midnight transitions to all players on the server.
// Category: world | Edition: free | Min Server Version: 1.4.0

let last_phase = "";

fn resolve_phase(hour) {
    if hour >= 6 && hour < 18 {
        "day"
    } else if hour >= 18 && hour < 21 {
        "dusk"
    } else if hour >= 21 || hour < 4 {
        "night"
    } else {
        "dawn"
    }
}

fn on_world_time_update(world) {
    let phase = resolve_phase(world.hour);
    if phase == last_phase {
        return;
    }
    last_phase = phase;

    if phase == "dawn" {
        broadcast_chat("[World] Dawn is breaking. The night monsters are retreating.");
    } else if phase == "day" {
        broadcast_chat("[World] The sun has risen. Good time to gather resources!");
    } else if phase == "dusk" {
        broadcast_chat("[World] Dusk is falling. Prepare your torches and shelter.");
    } else if phase == "night" {
        broadcast_chat("[World] Night has arrived. Stay near a fire and watch the shadows.");
    }
}
