export const SYSTEM = #{
  name: "auto_tips_timer",
  phase: "after_dispatch",
  interval: 5.0,
  subscriptions: ["chat"]
};

fn update(ctx, dt) {
  let ticks = ctx.state_get("tip_ticks");
  if ticks == () {
    ticks = 0;
  }
  ctx.state_set("tip_ticks", ticks + 1);
}

fn on_event(ctx, event) {
  if event.kind != "chat" {
    return;
  }
  let raw = event.text;
  if raw == () {
    return;
  }
  if raw != "!kit" && raw != "/kit" && raw != "!Kit" {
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
  let now = ctx.state_get("tip_ticks");
  if now == () {
    now = 0;
  }
  let cd_key = "starter_cd_" + uid;
  let last = ctx.state_get(cd_key);
  if last != () && (now - last) < 60 {
    return;
  }
  ctx.state_set(cd_key, now);
  ctx.give_item(speaker, 2, 50);
  ctx.give_item(speaker, 3, 50);
  ctx.give_item(speaker, 8, 25);
}
