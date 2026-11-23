/**
 * `/api/builder/v1/sign` 的会话门（ADR-0207 §8）：调用方须持有效的 users 会话 Bearer
 * （43 位 base64url）。别的形状一律 401，不查库。
 *
 * 只校验「有没有一个有效会话」，不做用户级授权（签的是我们自己的 builder 归因密钥）。
 * 校验通过后写 `builderCallerId` 供按调用方限流。
 */
import type { MiddlewareHandler } from "hono";

import { createD1UserRepository, userCredentials, verifySession } from "@sigla/users/server";

import type { ServerEnv } from "../bindings";
import { json } from "../http";
import { avatarUrlResolver } from "../routes/users/avatarStorage";
import { followCountSource } from "../routes/users/followCounts";

const USER_SESSION_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const builderSessionGate: MiddlewareHandler<ServerEnv> = async (c, next) => {
  const header = c.req.header("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
  if (!USER_SESSION_TOKEN.test(token)) return json({ error: "unauthorized" }, 401);
  // 门自己缺绑定 = 服务端配置错：fail closed，绝不放行。
  if (!c.env.USER_DB) return json({ error: "session gate not configured" }, 503);
  const session = await verifySession(
    {
      repository: createD1UserRepository(
        c.env.USER_DB.withSession("first-primary"),
        avatarUrlResolver(c.env),
        followCountSource(c.env),
      ),
      credentials: userCredentials,
    },
    token,
    c.get("nowMs"),
  );
  if (!session) return json({ error: "unauthorized" }, 401);
  c.set("builderCallerId", `user:${session.userId}`);
  await next();
  return;
};
