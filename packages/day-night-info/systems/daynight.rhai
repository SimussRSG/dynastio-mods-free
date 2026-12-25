export const SYSTEM = #{
  name: "day_night_tracker",
  phase: "after_dispatch",
  interval: 5.0,
  subscriptions: []
};

fn update(ctx, dt) {
  let sec = ctx.state_get("cycle_sec");
  if sec == () {
    sec = 0;
  }
  sec = sec + 5;
  if sec >= 1200 {
    sec = 0;
  }
  ctx.state_set("cycle_sec", sec);
  let phase = "day";
  if sec >= 720 {
    phase = "night";
  } else if sec >= 600 {
    phase = "dusk";
  } else if sec < 120 {
    phase = "dawn";
  }
  ctx.state_set("phase", phase);
}
