import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { reportError } from "@sigla/observability/cloudflare";
import {
  createD1BlockRepository,
  createD1FollowRepository,
  SocialBlockError,
  SocialFollowError,
  type BlockRepository,
  type FollowRepository,
} from "@sigla/social/server";
import type { DeviceSessionWire } from "@sigla/users/contract";
import {
  authenticateUser,
  ComputerLimitError,
  createD1DeviceSessionRepository,
  createD1UserRepository,
  createSiweWalletProof,
  userCredentials,
  UserError,
  verifySession,
  type AvatarStore,
  type DeviceSession,
  type PairingDependencies,
  type SessionClient,
  type UserDependencies,
  type VerifiedSession,
} from "@sigla/users/server";

import type { RateLimitBinding, ServerEnv } from "../../bindings";
import { avatarUrlResolver, r2AvatarStore } from "./avatarStorage";
import { followCountSource } from "./followCounts";
import { fetchExtraAgents } from "./hyperliquidAgents";

export const userIdSchema = z.uuidv4();
export const usernameSchema = z.string().regex(/^[A-Za-z0-9]{3,20}$/);

export function userRepositoryRuntime(c: Context<ServerEnv>): UserDependencies["repository"] {
  return createD1UserRepository(
    userDatabase(c),
    avatarUrlResolver(c.env),
    followCountSource(c.env),
  );
}

/** 头像存储端口（R2）。桶或公开 origin 未配置 = 503（fail closed）。 */
export function userAvatarStore(c: Context<ServerEnv>): AvatarStore {
  if (!c.env.USER_MEDIA || !c.env.MEDIA_PUBLIC_ORIGIN)
    throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return r2AvatarStore(c.env.USER_MEDIA, avatarUrlResolver(c.env));
}

export function userDatabase(c: Context<ServerEnv>) {
  if (!c.env.USER_DB) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return c.env.USER_DB.withSession("first-primary");
}

/** 屏蔽记录仓储（SOCIAL_DB）。库未绑定 = 503。 */
export function socialBlockRepository(c: Context<ServerEnv>): BlockRepository {
  return createD1BlockRepository(socialGraphDatabase(c));
}

/** 关注图仓储（SOCIAL_DB，SIGLA-1933）。库未绑定 = 503，与屏蔽 / 私信一致。 */
export function socialFollowRepository(c: Context<ServerEnv>): FollowRepository {
  return createD1FollowRepository(socialGraphDatabase(c));
}

function socialGraphDatabase(c: Context<ServerEnv>) {
  if (!c.env.SOCIAL_DB) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return c.env.SOCIAL_DB.withSession("first-primary");
}

export function userRuntime(c: Context<ServerEnv>): UserDependencies {
  const { USER_AUTH_ORIGIN, USER_AUTH_CHAIN_ID } = c.env;
  if (!USER_AUTH_ORIGIN || !USER_AUTH_CHAIN_ID || !/^\d+$/.test(USER_AUTH_CHAIN_ID))
    throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  try {
    return {
      repository: userRepositoryRuntime(c),
      proof: createSiweWalletProof(USER_AUTH_ORIGIN, Number(USER_AUTH_CHAIN_ID)),
      credentials: userCredentials,
    };
  } catch {
    // 配置错误不向客户端暴露部署信息。
    throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  }
}

export function pairingRuntime(c: Context<ServerEnv>): PairingDependencies {
  const apiUrl = c.env.HYPERLIQUID_API_URL;
  if (!apiUrl) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return {
    ...userRuntime(c),
    sessions: createD1DeviceSessionRepository(userDatabase(c)),
    // 读不到链上名额就不放行（fail closed），也不伪装成调用方的错。
    namedAgents: (walletAddress) =>
      fetchExtraAgents(apiUrl, walletAddress).catch(() => {
        throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
      }),
  };
}

export type DeviceSessionActor = VerifiedSession;

/**
 * 当前 users 会话的完整身份（含 `sessionId` / `client`）。`clients` 限定签发端：
 * 手机才能扫码 / 签待签请求，电脑才能发起待签请求（ADR-0197 §2：判定在服务端按会话 `client` 做）。
 */
export async function userSession(
  c: Context<ServerEnv>,
  deps: Pick<UserDependencies, "repository" | "credentials">,
  clients?: readonly SessionClient[],
): Promise<DeviceSessionActor> {
  const session = await verifySession(deps, userBearer(c), c.get("nowMs"));
  if (!session) throw new UserError("SESSION_INVALID");
  if (c.req.method !== "GET") await userRateLimit(c.env.USER_LIMIT_60, `write:${session.userId}`);
  if (clients && !clients.includes(session.client))
    throw new HTTPException(403, { message: "CLIENT_FORBIDDEN" });
  return session;
}

const verifiedSessions = new WeakMap<Request, DeviceSessionActor>();

/**
 * 契约挂载的会话门（`mountEndpoint` 的 `before`，SIG-77）：先验会话、再读体与解析入参，未认证的坏请求拿不到入参校验细节。
 * 验过的会话按请求缓存，handler 经 `verifiedSessionOf` 取，不再验第二次。`clients` 同 `userSession`。
 */
export function requireUserSession(clients?: readonly SessionClient[]) {
  return async (c: Context<ServerEnv>): Promise<void> => {
    verifiedSessions.set(c.req.raw, await userSession(c, userRuntime(c), clients));
  };
}

/** `requireUserSession` 验过的会话；端点没挂会话门是挂载写错了（编程错误，直接抛）。 */
export function verifiedSessionOf(c: Context<ServerEnv>): DeviceSessionActor {
  const session = verifiedSessions.get(c.req.raw);
  if (session === undefined) throw new Error("endpoint mounted without requireUserSession");
  return session;
}

/** 设备会话的对外形状：IP 只给归属地，不给原文。 */
export function deviceSessionWire(session: DeviceSession): DeviceSessionWire {
  return {
    sessionId: session.sessionId,
    client: session.client,
    deviceLabel: session.deviceLabel,
    ua: session.ua,
    location: session.ipGeo,
    agentAddress: session.agentAddress,
    agentName: session.agentName,
    createdAt: session.createdAt,
    lastSeenAt: session.lastSeenAt,
    expiresAt: session.expiresAt,
    endedAt: session.endedAt,
    agentRevokedAt: session.agentRevokedAt,
    current: session.current,
  };
}

export function userMethodGate(...methods: string[]): MiddlewareHandler<ServerEnv> {
  return async (c, next) => {
    if (!methods.includes(c.req.method)) {
      c.header("Allow", [...methods, "OPTIONS"].join(", "));
      throw new HTTPException(405, { message: "METHOD_NOT_ALLOWED" });
    }
    await next();
  };
}

export async function readUserBody<T>(c: Context<ServerEnv>, schema: z.ZodType<T>): Promise<T> {
  if (c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    throw new HTTPException(415, { message: "UNSUPPORTED_MEDIA_TYPE" });
  let value: unknown;
  try {
    value = await c.req.json<unknown>();
  } catch {
    throw new UserError("VALIDATION_ERROR");
  }
  return schema.parse(value);
}

export async function requireEmptyUserBody(c: Context<ServerEnv>): Promise<void> {
  if ((await c.req.text()) !== "") throw new UserError("VALIDATION_ERROR");
}

export function userBearer(c: Context<ServerEnv>): string {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(c.req.header("Authorization") ?? "");
  const token = match?.[1];
  if (!token) throw new UserError("SESSION_INVALID");
  return token;
}

export async function userRateLimit(
  binding: RateLimitBinding | undefined,
  key: string,
): Promise<void> {
  if (!binding) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  const result = await binding.limit({ key });
  if (!result.success) throw new HTTPException(429, { message: "RATE_LIMITED" });
}

export function userIp(headers: Headers): string {
  // 生产由 Cloudflare 写入；本地无此头时共用一个限流桶，不信任 X-Forwarded-For。
  return headers.get("CF-Connecting-IP") ?? "local";
}

/** Cloudflare 报的请求方「城市, 国家」（≤120 字）：配对与待签请求的电脑位置同一口径（ADR-0250 §5）。 */
export function userPlace(request: Request): string | null {
  const cf = request.cf as { city?: unknown; country?: unknown } | undefined;
  const place = [cf?.city, cf?.country].filter((part): part is string => typeof part === "string");
  return place.length > 0 ? place.join(", ").slice(0, 120) : null;
}

export async function userActor(c: Context<ServerEnv>, deps: UserDependencies): Promise<string> {
  const userId = await authenticateUser(deps, userBearer(c), c.get("nowMs"));
  if (c.req.method !== "GET") await userRateLimit(c.env.USER_LIMIT_60, `write:${userId}`);
  return userId;
}

const verifiedActors = new WeakMap<Request, string>();

/**
 * 契约挂载的「仅需用户身份」门（`mountEndpoint` 的 `before`）：同 `userActor`（含写限流），验过的 `userId` 按请求缓存，
 * handler 经 `verifiedActorOf` 取。
 */
export function requireUserActor() {
  return async (c: Context<ServerEnv>): Promise<void> => {
    verifiedActors.set(c.req.raw, await userActor(c, userRuntime(c)));
  };
}

/** `requireUserActor` 验过的用户；端点没挂这道门是挂载写错了（编程错误，直接抛）。 */
export function verifiedActorOf(c: Context<ServerEnv>): string {
  const userId = verifiedActors.get(c.req.raw);
  if (userId === undefined) throw new Error("endpoint mounted without requireUserActor");
  return userId;
}

/** 关注图（social）的错误码：沿用 SIGLA-1933 前 users 的状态码，HTTP 契约不变。 */
const FOLLOW_ERROR_STATUS = { SELF_FOLLOW: 400, FOLLOW_UNAVAILABLE: 403 } as const;

export function userErrorResponse(error: Error, c: Context<ServerEnv>): Response {
  if (error instanceof z.ZodError) return c.json({ error: "VALIDATION_ERROR" }, 400);
  // 扫码后名额才被占满（扫码时没定顶替对象）：这一单登录不了（ADR-0208 §4）。
  if (error instanceof ComputerLimitError) return c.json({ error: "COMPUTER_LIMIT" }, 409);
  if (error instanceof HTTPException) {
    if (error.status === 429) c.header("Retry-After", "60");
    return c.json({ error: error.message }, error.status);
  }
  if (error instanceof SocialBlockError) return c.json({ error: error.code }, 400);
  if (error instanceof SocialFollowError)
    return c.json({ error: error.code }, FOLLOW_ERROR_STATUS[error.code]);
  if (error instanceof UserError) {
    const status = {
      VALIDATION_ERROR: 400,
      INVALID_CURSOR: 400,
      SESSION_INVALID: 401,
      SESSION_EXPIRED: 401,
      SESSION_COMPROMISED: 401,
      CHALLENGE_INVALID: 401,
      INVALID_SIGNATURE: 401,
      USERNAME_REQUIRED: 403,
      PAYLOAD_TOO_LARGE: 413,
      UNSUPPORTED_IMAGE_TYPE: 415,
      USER_NOT_FOUND: 404,
      USERNAME_UNAVAILABLE: 409,
      USERNAME_COOLDOWN: 409,
      SESSION_NOT_FOUND: 404,
      RENEWAL_INVALID: 409,
    } as const;
    if (status[error.code] === 401) c.header("WWW-Authenticate", "Bearer");
    return c.json(
      { error: error.code, ...(error.retryAt ? { retryAt: error.retryAt } : {}) },
      status[error.code],
    );
  }
  // 不记录请求体、签名、token、SQL 或钱包地址；上报走白名单脱敏（ADR-0317 §3）。
  console.error("USER_INTERNAL_ERROR");
  reportError(error);
  // `requestId` = trace id，与全局 onError 的 500 体同一字段（ADR-0317 §4）；只增字段，`error` 不变（SIG-45 review #9）。
  return c.json({ error: "INTERNAL_ERROR", requestId: c.get("requestId") }, 500);
}
