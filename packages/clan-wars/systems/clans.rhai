export const SYSTEM = #{
  name: "clan_wars_timer",
  phase: "after_dispatch",
  interval: 5.0,
  subscriptions: []
};

fn update(ctx, dt) {
  let sec = ctx.state_get("war_sec");
  if sec == () {
    sec = 0;
  }
  sec = sec + 5;
  if sec >= 1800 {
    sec = 0;
  }
  ctx.state_set("war_sec", sec);
}
