import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

import type { MountOptions } from "@sigla/contract-kit/hono";
import { EXECUTION_API_BASE } from "@sigla/trade-execution/contract";

import type { ExecutionEnv } from "../app";
import type { ExecutionIdentity, ExecutionOwner } from "../owner/ExecutionOwner";
import { serverRpc } from "../platform/rpcClients";

/**
 * Bearer → server `SessionRpc.verifySession`（做法同 apps/bot / apps/strategy，ADR-0188）：会话每次实时复验、不缓存（ADR-0320 §5）。
 * server 不可用回 503，不伪装成会话无效（否则客户端会误清本地会话）；会话无效 401，不结算。
 */
export async function requireSession(c: Context<ExecutionEnv>): Promise<void> {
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
  c.set("owner", {
    userId: session.userId,
    masterAddress: session.walletAddress,
    client: session.client,
  });
}

/** 非契约挂载的路由用的中间件形态。 */
export const sessionGate: MiddlewareHandler<ExecutionEnv> = async (c, next) => {
  await requireSession(c);
  await next();
};

/**
 * 契约端点的挂载选项（ADR-0319 §2）：描述符路径是完整线上路径（`/v1/...`）；鉴权一律在 `before`——方法门之后、读体与入参校验之前。
 */
export const open: MountOptions<ExecutionEnv> = {
  base: EXECUTION_API_BASE,
  before: requireSession,
};

/** 会话有效 + 只给手机（交回签名 / 放弃请求，ADR-0197 §2），非手机回 403 `PHONE_REQUIRED`。 */
export const phoneOnly: MountOptions<ExecutionEnv> = {
  base: EXECUTION_API_BASE,
  before: async (c) => {
    await requireSession(c);
    requirePhone(c.get("owner"));
  },
};

/** 会话所属所有者的 DO 与身份。 */
export function ownerOf(c: Context<ExecutionEnv>): {
  readonly owner: ExecutionIdentity;
  readonly stub: DurableObjectStub<ExecutionOwner>;
} {
  const owner = c.get("owner");
  return { owner, stub: c.env.EXECUTION_OWNER.getByName(owner.userId) };
}

/** 手机专属的动作（交回签名 / 放弃请求）：非手机会话回 403 `PHONE_REQUIRED`（ADR-0197 §2）。 */
export function requirePhone(owner: ExecutionIdentity): void {
  if (owner.client !== "mobile") throw new HTTPException(403, { message: "PHONE_REQUIRED" });
}

export async function jsonBody(c: Context<ExecutionEnv>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new HTTPException(400, { message: "VALIDATION_ERROR" });
  }
}
