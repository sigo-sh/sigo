import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

import { BOT_API_BASE } from "@sigla/bot/contract";
import { sessionCan, type BotAccess, type BotCapability } from "@sigla/bot/server";
import type { MountOptions } from "@sigla/contract-kit/hono";

import type { BotEnv } from "../app";
import type { OwnerIdentity } from "../owner/kernel/OwnerKernel";
import { readBotAccess } from "../platform/botConfig";
import { serverRpc } from "../platform/rpcClients";

/**
 * Bearer → server `SessionRpc.verifySession` → KV paused。会话每次直查、不缓存（ADR-0188）。
 * server 不可用回 503，不伪装成会话无效（否则客户端会误清本地会话）。
 */
export async function requireSession(c: Context<BotEnv>): Promise<void> {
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
  // users 的「会话钱包」在 bot 语言里叫 master 地址（读 HL 用，CONTEXT.md「所有者」）。
  c.set("owner", {
    userId: session.userId,
    masterAddress: session.walletAddress,
    client: session.client,
    ...(session.sessionId ? { sessionId: session.sessionId } : {}),
    // 权益快照随每个请求进 DO（按 version 失效，ADR-0239 §6）；server 没装配上时缺省。
    ...(session.entitlement ? { entitlement: session.entitlement } : {}),
  });
  c.set("access", await readBotAccess(c.env.BOT_CONFIG));
}

/** 非契约挂载的路由（字节上传）用的中间件形态。 */
export const sessionGate: MiddlewareHandler<BotEnv> = async (c, next) => {
  await requireSession(c);
  await next();
};

/**
 * 按会话 `client` 查能力表（ADR-0197 §2）：手机专属的动作在 web / desktop 会话上回 403 `PHONE_REQUIRED`，
 * 客户端据此改走手机待签请求。
 */
export function requireCapability(owner: OwnerIdentity, capability: BotCapability): void {
  if (!sessionCan(owner.client, capability))
    throw new HTTPException(403, { message: "PHONE_REQUIRED" });
}

/** 全局暂停 → 503（`/me` 例外：它要把这一态回给客户端渲染）。 */
export function requireOpen(access: BotAccess): void {
  if (access === "paused") throw new HTTPException(503, { message: "PAUSED" });
}

/**
 * 契约端点的挂载选项（ADR-0319 §2，SIG-226）：描述符路径是完整线上路径（`/v1/...`）；鉴权一律在 `before`——方法门之后、读体与入参
 * 校验之前——未认证 / 暂停 / 端不对的请求拿不到入参细节。
 */
type BotMount = MountOptions<BotEnv>;

/** 只要会话有效（`/me` 要把暂停态回给客户端渲染；删自己的数据不受全局暂停限制）。 */
export const sessionOnly: BotMount = { base: BOT_API_BASE, before: requireSession };

/** 会话有效 + 未全局暂停：绝大多数端点。 */
export const open: BotMount = {
  base: BOT_API_BASE,
  before: async (c) => {
    await requireSession(c);
    requireOpen(c.get("access"));
  },
};

/** 会话有效 + 未暂停 + 会话端有这项能力（手机专属动作，ADR-0197 §2）。 */
export function capable(capability: BotCapability): BotMount {
  return {
    base: BOT_API_BASE,
    before: async (c) => {
      await requireSession(c);
      requireOpen(c.get("access"));
      requireCapability(c.get("owner"), capability);
    },
  };
}

/** 会话有效 + 会话端有这项能力（不看暂停）。 */
export function capableEvenPaused(capability: BotCapability): BotMount {
  return {
    base: BOT_API_BASE,
    before: async (c) => {
      await requireSession(c);
      requireCapability(c.get("owner"), capability);
    },
  };
}

/** 会话有效 + 未暂停 + 只给某一端的会话（桌面接入只给桌面、扫码钉住 / 批准卡只给手机），不对回 403 `code`。 */
export function openFor(client: "mobile" | "desktop", code: string): BotMount {
  return {
    base: BOT_API_BASE,
    before: async (c) => {
      await requireSession(c);
      requireOpen(c.get("access"));
      if (c.get("owner").client !== client) throw new HTTPException(403, { message: code });
    },
  };
}

/** 不走所有者会话的端点（凭据在请求体里，如桌面执行器的 MAC 封过的接入码 / 节点引用）：只去掉前缀。 */
export const unauthenticated: BotMount = { base: BOT_API_BASE };

/** 会话所属所有者与它的 DO（`open` / `capable` 门之后调）。 */
export function ownerStub(c: Context<BotEnv>) {
  const owner = c.get("owner");
  return { owner, stub: c.env.BOT_OWNER.getByName(owner.userId) };
}
