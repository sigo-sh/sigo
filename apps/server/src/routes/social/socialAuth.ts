import type { Context } from "hono";

import type { ServerEnv } from "../../bindings";
import { userActor, userRuntime } from "../users/userHttp";

/**
 * 社交端点的会话门（契约挂载的 `before`，SIG-226）：先验会话、再读体与解析入参——未认证的请求拿不到入参校验细节，
 * 也不为它解析请求体。验过的 user_id 按请求缓存，handler 经 `actorOf` / `optionalActorOf` 取，不再验第二次。
 */
const actors = new WeakMap<Request, string | null>();

/** 必须登录：无 / 坏 Bearer → 401（`userActor` 抛，由挂载处的 onError 落成 `{ error }`）。 */
export async function requireActor(c: Context<ServerEnv>): Promise<void> {
  actors.set(c.req.raw, await userActor(c, userRuntime(c)));
}

/**
 * 可选会话（SIGLA-2297）：没带 Bearer 就是匿名访客（公开群可读）；带了但无效仍 401——客户端据此清会话，
 * 不把坏凭据静默当访客。
 */
export async function optionalActor(c: Context<ServerEnv>): Promise<void> {
  actors.set(
    c.req.raw,
    c.req.header("Authorization") === undefined ? null : await userActor(c, userRuntime(c)),
  );
}

/** `requireActor` 验过的 user_id；端点没挂会话门是挂载写错了（编程错误，直接抛）。 */
export function actorOf(c: Context<ServerEnv>): string {
  const actor = actors.get(c.req.raw);
  if (typeof actor !== "string") throw new Error("social endpoint mounted without requireActor");
  return actor;
}

/** `optionalActor` 的结果：null = 匿名访客。 */
export function optionalActorOf(c: Context<ServerEnv>): string | null {
  if (!actors.has(c.req.raw)) throw new Error("social endpoint mounted without optionalActor");
  return actors.get(c.req.raw) ?? null;
}
