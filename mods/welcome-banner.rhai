// welcome-banner.rhai
// Sends a customizable welcome banner to players when they join the server.
// Category: community | Edition: free | Min Server Version: 1.4.0

const SERVER_NAME = "Dynast.io Community Server";
const MOTD_LINES = [
    "========================================",
    "  Welcome to " + SERVER_NAME + "!",
    "  Type /help for available commands.",
    "  Be respectful and enjoy the survival!",
    "========================================"
];

fn on_player_join(player) {
    let name = if player.name != () { player.name } else { "Survivor" };
    for line in MOTD_LINES {
        send_chat(player.id, line);
    }
    send_chat(player.id, "Glad to have you here, " + name + "!");
}
