export const SYSTEM = #{
  name: "welcome_tracker",
  phase: "after_dispatch",
  interval: 1.0,
  subscriptions: []
};

fn update(ctx, dt) {
  for p in ctx.query(["Authentication", "Health"]) {
    if !ctx.has(p, "simuss:welcome:WelcomedPlayer") {
      let uid = ctx.get(p, "Authentication", "user");
      let nickname = ctx.get(p, "Authentication", "gameplay_nickname");
      ctx.insert(p, "simuss:welcome:WelcomedPlayer", #{
        uid: uid,
        nickname: nickname,
        greeted: true
      });
    }
  }
}
