export const SYSTEM = #{
  name: "chat_antispam",
  phase: "after_dispatch",
  interval: 1.0,
  subscriptions: ["chat"]
};

fn update(ctx, dt) {
  let sec = ctx.state_get("sec");
  if sec == () {
    sec = 0;
  }
  ctx.state_set("sec", sec + 1);
}

fn on_event(ctx, event) {
  if event.kind != "chat" {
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
  let now = ctx.state_get("sec");
  if now == () {
    now = 0;
  }
  let count_key = "cnt_" + uid;
  let win_key = "win_" + uid;
  let win = ctx.state_get(win_key);
  let cnt = ctx.state_get(count_key);
  if win == () || (now - win) > 10 {
    ctx.state_set(win_key, now);
    ctx.state_set(count_key, 1);
  } else {
    if cnt == () {
      cnt = 0;
    }
    ctx.state_set(count_key, cnt + 1);
  }
}
