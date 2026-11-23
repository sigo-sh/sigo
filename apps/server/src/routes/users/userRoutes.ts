import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { except } from "hono/combine";
import { z } from "zod";

import {
  blockState,
  createD1DirectConversationDirectory,
  directConversationIdOf,
  directPairOf,
  followState,
  listFollowPage,
} from "@sigla/social/server";
import { parseSearchIntent, TRADER_SEARCH_MIN_QUERY_LENGTH } from "@sigla/unified-search";
import {
  AVATAR_MAX_BYTES,
  createLoginChallenge,
  createUserSession,
  findFollowListUsers,
  getPublicUserProfile,
  getUserByUsername,
  getUserByWalletAddress,
  getUserProfile,
  hashUserSecret,
  refreshUserSession,
  removeUserAvatar,
  requireBlockTarget,
  requireFollowListOwner,
  requireFollowParticipants,
  revokeCurrentSession,
  setUsername,
  updateUserProfile,
  uploadUserAvatar,
  usernameAvailability,
  verifySession,
} from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { cryptoOrderRoutes } from "../billing/cryptoPrepay";
import { loginInstallationSchema } from "./devices/loginInstallationSchema";
import { userDeviceRoutes } from "./devices/userDeviceRoutes";
import { userFavoriteRoutes } from "./favorites/userFavoriteRoutes";
import { decodeFollowCursor, followPageWire } from "./followCursor";
import { pairingRoutes } from "./pairing/pairingRoutes";
import { deviceSessionRoutes } from "./sessions/deviceSessionRoutes";
import { sessionsEnded } from "./sessions/sessionsEnded";
import { agentRemovalRoutes, signRequestRoutes } from "./sign-requests/signRequestRoutes";
import { recommendTraders } from "./traderRecommendations";
import { searchTraders } from "./traderSearch";
import { traderRecommendationRuntime, traderSearchRuntime } from "./traderSearchRuntime";
import {
  readUserBody,
  requireEmptyUserBody,
  socialBlockRepository,
  socialFollowRepository,
  userActor,
  userAvatarStore,
  userBearer,
  userErrorResponse,
  userIdSchema,
  userIp,
  userMethodGate,
  usernameSchema,
  userRateLimit,
  userRepositoryRuntime,
  userRuntime,
} from "./userHttp";
import { userSocketRoutes } from "./userSockets";

export const userRoutes = new Hono<ServerEnv>();
userRoutes.onError(userErrorResponse);
userRoutes.use("*", async (c, next) => {
  const started = performance.now();
  await next();
  // eslint-disable-next-line no-console -- Worker 结构化请求指标用 info，不将正常请求伪报为告警；不含身份或凭据
  console.info(
    JSON.stringify({
      event: "user_api_request",
      requestId: c.get("requestId"),
      operation: c.req.routePath,
      method: c.req.method,
      status: c.res.status,
      durationMs: performance.now() - started,
    }),
  );
});
// 请求体上限：只有头像上传放宽到 2 MB（SIGLA-1935），其余 JSON 端点仍是 4 KB。
const jsonBodyLimit: MiddlewareHandler<ServerEnv> = bodyLimit({
  maxSize: 4096,
  onError: (c) => c.json({ error: "PAYLOAD_TOO_LARGE" }, 413),
});
const avatarBodyLimit: MiddlewareHandler<ServerEnv> = bodyLimit({
  maxSize: AVATAR_MAX_BYTES,
  onError: (c) => c.json({ error: "PAYLOAD_TOO_LARGE" }, 413),
});
userRoutes.use("/me/avatar", avatarBodyLimit);
userRoutes.use(
  "*",
  except((c) => c.req.path.endsWith("/me/avatar"), jsonBodyLimit),
);
userRoutes.use("*", async (c, next) => {
  await userRateLimit(c.env.USER_LIMIT_120, `request:${userIp(c.req.raw.headers)}`);
  await next();
});

// WS 升级先注册：`/me/sign-requests/socket` 要先于契约路由的 `/:requestId` 命中。
userRoutes.route("/", userSocketRoutes);
userRoutes.route("/me/favorites", userFavoriteRoutes);
userRoutes.route("/me/devices", userDeviceRoutes);
userRoutes.route("/me/sessions", deviceSessionRoutes);
userRoutes.route("/me/sign-requests", signRequestRoutes);
userRoutes.route("/me/agent-removals", agentRemovalRoutes);
userRoutes.route("/pairings", pairingRoutes);
// 加密预付下单 / 查单（ADR-0236 修订，SIGLA-1932）：沿用 users 会话门与错误形状。
userRoutes.route("/me/billing/crypto-orders", cryptoOrderRoutes);

userRoutes.all("/auth/challenges", userMethodGate("POST"), async (c) => {
  const input = await readUserBody(
    c,
    z.strictObject({ walletAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/) }),
  );
  const deps = userRuntime(c);
  const address = deps.proof.normalizeAddress(input.walletAddress);
  await userRateLimit(c.env.USER_LIMIT_10, `challenge-ip:${userIp(c.req.raw.headers)}`);
  await userRateLimit(
    c.env.USER_LIMIT_5,
    `challenge-address:${await deps.credentials.hash(address)}`,
  );
  return c.json(await createLoginChallenge(deps, address, c.get("nowMs")), 201);
});

userRoutes.all("/auth/session", userMethodGate("POST", "DELETE"), async (c) => {
  if (c.req.method === "DELETE") {
    await requireEmptyUserBody(c);
    const token = userBearer(c);
    const deps = userRuntime(c);
    const now = c.get("nowMs");
    const session = await verifySession(deps, token, now);
    await revokeCurrentSession(deps, token, now);
    if (session?.sessionId) await sessionsEnded(c.env, session.userId, [session.sessionId], now);
    return c.body(null, 204);
  }
  const input = await readUserBody(
    c,
    z.strictObject({
      challengeId: userIdSchema,
      installation: loginInstallationSchema.optional(),
      signature: z
        .templateLiteral(["0x", z.string()])
        .refine((value) => /^0x[0-9a-fA-F]{130}$/.test(value)),
    }),
  );
  await userRateLimit(c.env.USER_LIMIT_30, `session-ip:${userIp(c.req.raw.headers)}`);
  await userRateLimit(c.env.USER_LIMIT_10, `session-challenge:${input.challengeId}`);
  return c.json(
    await createUserSession(
      userRuntime(c),
      input.challengeId,
      input.signature,
      c.get("nowMs"),
      input.installation,
    ),
    200,
  );
});

// refresh token 只在这里有效（ADR-0249）：每用一次换一对新的，其余接口只认 access token。
userRoutes.all("/auth/refresh", userMethodGate("POST"), async (c) => {
  const input = await readUserBody(c, z.strictObject({ refreshToken: z.string().max(64) }));
  await userRateLimit(c.env.USER_LIMIT_30, `refresh-ip:${userIp(c.req.raw.headers)}`);
  return c.json(await refreshUserSession(userRuntime(c), input.refreshToken, c.get("nowMs")), 200);
});

userRoutes.all("/auth/sessions", userMethodGate("DELETE"), async (c) => {
  await requireEmptyUserBody(c);
  const deps = userRuntime(c);
  await deps.repository.revokeSessions(
    await userActor(c, deps),
    new Date(c.get("nowMs")).toISOString(),
  );
  return c.body(null, 204);
});

userRoutes.all("/me", userMethodGate("GET", "PATCH"), async (c) => {
  const deps = userRuntime(c);
  const actor = await userActor(c, deps);
  if (c.req.method === "GET") return c.json(await getUserProfile(deps.repository, actor));
  const input = await readUserBody(
    c,
    z
      .strictObject({
        displayName: z.string().nullable().optional(),
        bio: z.string().nullable().optional(),
        showTradingStats: z.boolean().optional(),
        discoverable: z.boolean().optional(),
      })
      .refine((value) => Object.keys(value).length > 0),
  );
  return c.json(
    await updateUserProfile(
      deps.repository,
      actor,
      {
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
        ...(input.showTradingStats !== undefined
          ? { showTradingStats: input.showTradingStats }
          : {}),
        ...(input.discoverable !== undefined ? { discoverable: input.discoverable } : {}),
      },
      c.get("nowMs"),
    ),
  );
});

userRoutes.all("/me/avatar", userMethodGate("POST", "DELETE"), async (c) => {
  const deps = userRuntime(c);
  const actor = await userActor(c, deps);
  const store = userAvatarStore(c);
  if (c.req.method === "DELETE") {
    await requireEmptyUserBody(c);
    return c.json(await removeUserAvatar(deps.repository, store, actor, c.get("nowMs")));
  }
  // 图片二进制：类型以魔数为准（use case 内判定），不看 Content-Type。
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  return c.json(await uploadUserAvatar(deps.repository, store, actor, bytes, c.get("nowMs")));
});

// 本地开发的媒体读路由兜底：线上头像走 R2 自定义域直读，不经本 Worker。
userRoutes.get("/media/*", async (c) => {
  if (c.env.SIGLA_ENV !== "local" || !c.env.USER_MEDIA) return c.json({ error: "not found" }, 404);
  const key = decodeURIComponent(
    c.req.path.slice(c.req.path.indexOf("/media/") + "/media/".length),
  );
  if (!key.startsWith("avatars/")) return c.json({ error: "not found" }, 404);
  const object = await c.env.USER_MEDIA.get(key);
  if (!object) return c.json({ error: "not found" }, 404);
  // 全局 `/api/user/v1/*` 默认 no-store；头像 key 不可变，这里显式覆盖成长缓存。
  c.header("Cache-Control", "public, max-age=31536000, immutable");
  c.header("Content-Type", object.httpMetadata?.contentType ?? "application/octet-stream");
  return c.body(object.body);
});

userRoutes.all("/me/username", userMethodGate("PUT"), async (c) => {
  const deps = userRuntime(c);
  const actor = await userActor(c, deps);
  const input = await readUserBody(c, z.strictObject({ username: usernameSchema }));
  return c.json(await setUsername(deps.repository, actor, input.username, c.get("nowMs")));
});

userRoutes.all("/usernames/:username/availability", userMethodGate("GET"), async (c) => {
  const deps = userRuntime(c);
  const actor = await userActor(c, deps);
  return c.json(
    await usernameAvailability(
      deps.repository,
      actor,
      usernameSchema.parse(c.req.param("username")),
      c.get("nowMs"),
    ),
  );
});

userRoutes.all("/users/by-username/:username", userMethodGate("GET"), async (c) =>
  c.json(
    await getUserByUsername(
      userRepositoryRuntime(c),
      usernameSchema.parse(c.req.param("username")),
    ),
  ),
);

// 地址身份反查（ADR-0251）：只认完整地址，按 IP 与会话双桶限流，防批量扫描「地址 → 用户」。
// 未命中（非 Sigla / 未命名 / 已注销 / 未公开交易表现）统一返回 `null`，响应逐字节相同。
const walletAddressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
userRoutes.all("/users/by-address/:address", userMethodGate("GET"), async (c) => {
  const address = walletAddressSchema.parse(c.req.param("address"));
  await userRateLimit(c.env.USER_LIMIT_30, `trader-address-ip:${userIp(c.req.raw.headers)}`);
  const authorization = c.req.header("Authorization");
  if (authorization)
    await userRateLimit(
      c.env.USER_LIMIT_30,
      `trader-address-session:${await hashUserSecret(authorization)}`,
    );
  return c.json(await getUserByWalletAddress(userRepositoryRuntime(c), address));
});

// 交易员搜索（ADR-0251）：Sigla 用户 + Leaderboard 合并；完整地址走直达卡。
// 至少 2 个字符（地址除外），按 IP / 会话双桶限流，防批量扫描「地址 → 用户」。
userRoutes.all("/traders/search", userMethodGate("GET"), async (c) => {
  const input = z
    .strictObject({ q: z.string().min(TRADER_SEARCH_MIN_QUERY_LENGTH).max(80) })
    .parse(c.req.query());
  await userRateLimit(c.env.USER_LIMIT_30, `trader-search-ip:${userIp(c.req.raw.headers)}`);
  const authorization = c.req.header("Authorization");
  if (authorization)
    await userRateLimit(
      c.env.USER_LIMIT_30,
      `trader-search-session:${await hashUserSecret(authorization)}`,
    );
  return c.json(await searchTraders(parseSearchIntent(input.q), traderSearchRuntime(c)));
});

// 搜索空态推荐交易员（SIGLA-2105）：30D 榜单过滤后的前 N，Sigla 公开用户叠身份。
// 公开读面，按 IP 限流；榜单读失败降级为空列表，不让搜索空态整体失败。
userRoutes.all("/traders/recommended", userMethodGate("GET"), async (c) => {
  await userRateLimit(c.env.USER_LIMIT_30, `trader-recommended-ip:${userIp(c.req.raw.headers)}`);
  return c.json(await recommendTraders(traderRecommendationRuntime(c)));
});

userRoutes.all("/users/:userId", userMethodGate("GET"), async (c) =>
  c.json(
    await getPublicUserProfile(userRepositoryRuntime(c), userIdSchema.parse(c.req.param("userId"))),
  ),
);

userRoutes.all("/me/following/:userId", userMethodGate("GET", "PUT", "DELETE"), async (c) => {
  if (c.req.method !== "GET") await requireEmptyUserBody(c);
  const deps = userRuntime(c);
  const actor = await userActor(c, deps);
  const target = userIdSchema.parse(c.req.param("userId"));
  // 身份预检归 users，关注图归 social（SOCIAL_DB，SIGLA-1933）；库未绑定 = 503，与屏蔽 / 私信一致。
  const graph = { follows: socialFollowRepository(c), blocks: socialBlockRepository(c) };
  await requireFollowParticipants(deps.repository, actor, target);
  return c.json(
    await followState(
      graph,
      actor,
      target,
      c.req.method === "GET" ? undefined : c.req.method === "PUT",
      c.get("nowMs"),
    ),
  );
});

/**
 * 屏蔽联动私信（ADR-0252 §6，SIGLA-2141）：SOCIAL_DB 的屏蔽记录提交后，把方向推进会话 DO
 *（不可发 + 断开被屏蔽方的在线连接），并把会话从屏蔽者的收件箱隐藏 / 恢复。
 * 没开过私信就不实例化 DO；任一步失败让请求失败，客户端重试（blockState 与联动都幂等）。
 */
async function syncDirectBlock(
  c: Context<ServerEnv>,
  blockerId: string,
  blockedId: string,
  blocked: boolean,
): Promise<void> {
  if (!c.env.SOCIAL_DB) return;
  const pair = directPairOf(blockerId, blockedId);
  const directory = createD1DirectConversationDirectory(
    c.env.SOCIAL_DB.withSession("first-primary"),
  );
  if (!(await directory.has(pair))) return;
  const conversationId = await directConversationIdOf(blockerId, blockedId);
  if (c.env.SOCIAL_DIRECT_CONVERSATION)
    await c.env.SOCIAL_DIRECT_CONVERSATION.getByName(conversationId).setBlocked(blockerId, blocked);
  if (c.env.SOCIAL_INBOX)
    await c.env.SOCIAL_INBOX.getByName(blockerId).setHidden(conversationId, blocked);
}

// 屏蔽（SIGLA-2088）。GET 只读屏蔽者自己的方向，被屏蔽方读到的恒为 false，不泄露被屏蔽。
userRoutes.all("/me/blocks/:userId", userMethodGate("GET", "PUT", "DELETE"), async (c) => {
  if (c.req.method !== "GET") await requireEmptyUserBody(c);
  const deps = userRuntime(c);
  const actor = await userActor(c, deps);
  const target = userIdSchema.parse(c.req.param("userId"));
  // 取消屏蔽不预检：对方后来注销 / 改名也要能解除。
  if (c.req.method !== "DELETE" && actor !== target)
    await requireBlockTarget(deps.repository, target);
  // 屏蔽记录、双向关注清理与计数回退在 SOCIAL_DB 同一 batch（SIGLA-1933）。
  const result = await blockState(
    { blocks: socialBlockRepository(c) },
    actor,
    target,
    c.req.method === "GET" ? undefined : c.req.method === "PUT",
    c.get("nowMs"),
  );
  if (c.req.method !== "GET") await syncDirectBlock(c, actor, target, c.req.method === "PUT");
  return c.json(result);
});

for (const direction of ["followers", "following"] as const) {
  userRoutes.all(`/users/:userId/${direction}`, userMethodGate("GET"), async (c) => {
    const userId = userIdSchema.parse(c.req.param("userId"));
    const query = z
      .strictObject({
        limit: z
          .string()
          .regex(/^(?:[1-9]|[1-4][0-9]|50)$/)
          .optional(),
        cursor: z.string().optional(),
      })
      .parse(c.req.query());
    const limit = query.limit === undefined ? 20 : Number(query.limit);
    const cursor = decodeFollowCursor(query.cursor, userId, direction);
    const repository = userRepositoryRuntime(c);
    await requireFollowListOwner(repository, userId);
    const page = await listFollowPage(
      socialFollowRepository(c),
      (ids) => findFollowListUsers(repository, ids),
      userId,
      direction,
      limit,
      cursor,
    );
    return c.json(followPageWire(page, userId, direction));
  });
}

userRoutes.all("*", (c) => c.json({ error: "ROUTE_NOT_FOUND" }, 404));
