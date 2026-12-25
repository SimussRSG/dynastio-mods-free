export const SYSTEM = #{
  name: "kits_command",
  phase: "after_dispatch",
  interval: 1.0,
  subscriptions: ["chat"]
};

fn update(ctx, dt) {
  let sec = ctx.state_get("kit_sec");
  if sec == () {
    sec = 0;
  }
  ctx.state_set("kit_sec", sec + 1);
}

fn on_event(ctx, event) {
  if event.kind != "chat" {
    return;
  }
  let raw = event.text;
  if raw == () {
    return;
  }
  let kind = "";
  if raw == "!buildkit" || raw == "/buildkit" {
    kind = "build";
  } else if raw == "!pvpkit" || raw == "/pvpkit" {
    kind = "pvp";
  } else if raw == "!vipkit" || raw == "/vipkit" {
    kind = "vip";
  } else {
    return;
  }

  let speaker = event.speaker;
  if speaker == () {
    return;
  }
  let uid = ctx.get(speaker, "Authentication", "user");
  if uid == () || uid == "" {
    return;
  }
  let now = ctx.state_get("kit_sec");
  if now == () {
    now = 0;
  }
  let cd_key = "kit_" + kind + "_" + uid;
  let last = ctx.state_get(cd_key);
  if last != () && (now - last) < 300 {
    return;
  }
  ctx.state_set(cd_key, now);

  if kind == "build" {
    ctx.give_item(speaker, 2, 250);
    ctx.give_item(speaker, 3, 250);
    ctx.give_item(speaker, 4, 100);
  } else if kind == "pvp" {
    ctx.give_item(speaker, 8, 100);
    ctx.give_item(speaker, 23, 150);
    ctx.give_item(speaker, 45, 50);
  } else {
    ctx.give_item(speaker, 2, 300);
    ctx.give_item(speaker, 3, 300);
    ctx.give_item(speaker, 4, 200);
    ctx.give_item(speaker, 45, 100);
    ctx.give_item(speaker, 156, 50);
  }
}
