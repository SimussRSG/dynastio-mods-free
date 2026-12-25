export const SYSTEM = #{
  name: "pvp_killfeed",
  phase: "after_dispatch",
  interval: 1.0,
  subscriptions: ["death"]
};

fn update(ctx, dt) {}

fn on_event(ctx, event) {
  if event.kind != "death" {
    return;
  }
  let total = ctx.state_get("deaths_total");
  if total == () {
    total = 0;
  }
  ctx.state_set("deaths_total", total + 1);
}
