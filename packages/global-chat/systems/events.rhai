export const SYSTEM = #{
  name: "chat_events",
  phase: "after_dispatch",
  interval: 1.0,
  subscriptions: ["chat"]
};

fn update(ctx, dt) {}

fn on_event(ctx, event) {}
