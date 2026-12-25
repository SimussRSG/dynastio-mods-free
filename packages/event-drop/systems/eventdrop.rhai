export const SYSTEM = #{
  name: "event_drop_scheduler",
  phase: "after_dispatch",
  interval: 5.0,
  subscriptions: []
};

fn update(ctx, dt) {
  let sec = ctx.state_get("drop_sec");
  if sec == () {
    sec = 0;
  }
  sec = sec + 5;
  if sec >= 1800 {
    sec = 0;
  }
  ctx.state_set("drop_sec", sec);
}
