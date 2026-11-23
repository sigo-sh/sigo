import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import type { MountOptions } from "@sigla/contract-kit/hono";
import { STRATEGY_API_BASE } from "@sigla/strategy/contract";

import type { StrategyEnv } from "../app";
import { serverRpc } from "../platform/rpcClients";

/**
 * Bearer → server `SessionRpc.verifySession`（做法同 apps/bot，ADR-0188）：会话每次直查、不缓存。
 * server 不可用回 503，不伪装成会话无效（否则客户端会误清本地会话）。挂在 `mountEndpoint` 的 `before`（SIG-226）：先于读体与入参
 * 校验，未认证的请求拿不到入参细节。
 */
export async function requireSession(c: Context<StrategyEnv>): Promise<void> {
  const token = /^Bearer (\S+)$/.exec(c.req.header("Authorization") ?? "")?.[1];
  if (!token) throw new HTTPException(401, { message: "SESSION_INVALID" });
  let session;
  try {
    session = await serverRpc(c.env).verifySession(token);
  } catch {
    console.error(JSON.stringify({ event: "session_rpc_failed" }));
    throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  }
  if (!session) throw new HTTPException(401, { message: "SESSION_INVALID" });
  c.set("userId", session.userId);
  c.set("sessionClient", session.client);
}

/** 客户端端点的挂载选项：描述符路径是完整线上路径（`/v1/...`），全部要所有者会话。 */
export const authed: MountOptions<StrategyEnv> = {
  base: STRATEGY_API_BASE,
  before: requireSession,
};

/** 会话所属所有者的 DO。路径里的 id 只在这个 DO 里查：别人的与不存在的一律 404，不区分。 */
export function ownerStub(c: Context<StrategyEnv>) {
  return c.env.STRATEGY_OWNER.getByName(c.get("userId"));
}
