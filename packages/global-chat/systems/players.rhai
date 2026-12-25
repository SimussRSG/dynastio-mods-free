export const SYSTEM = #{
  name: "chat_players",
  phase: "after_dispatch",
  interval: 0.5,
  subscriptions: []
};

fn update(ctx, dt) {
  for p in ctx.query(["Authentication", "Health", "Transform"]) {
    let uid = ctx.get(p, "Authentication", "user");
    let nickname = ctx.get(p, "Authentication", "gameplay_nickname");
    let ready = ctx.get(p, "Authentication", "inventory_authority_ready");
    let px = ctx.get(p, "Transform", "position.x");
    let py = ctx.get(p, "Transform", "position.y");
    if !ctx.has(p, "simuss:globalchat:ChatPlayer") {
      ctx.insert(p, "simuss:globalchat:ChatPlayer", #{
        uid: uid,
        nickname: nickname,
        ready: ready,
        x: px,
        y: py
      });
    } else {
      if ctx.get(p, "simuss:globalchat:ChatPlayer", "uid") != uid {
        ctx.set(p, "simuss:globalchat:ChatPlayer", "uid", uid);
      }
      if ctx.get(p, "simuss:globalchat:ChatPlayer", "nickname") != nickname {
        ctx.set(p, "simuss:globalchat:ChatPlayer", "nickname", nickname);
      }
      if ctx.get(p, "simuss:globalchat:ChatPlayer", "ready") != ready {
        ctx.set(p, "simuss:globalchat:ChatPlayer", "ready", ready);
      }
      if ctx.get(p, "simuss:globalchat:ChatPlayer", "x") != px {
        ctx.set(p, "simuss:globalchat:ChatPlayer", "x", px);
      }
      if ctx.get(p, "simuss:globalchat:ChatPlayer", "y") != py {
        ctx.set(p, "simuss:globalchat:ChatPlayer", "y", py);
      }
    }
  }
}
