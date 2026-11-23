import { z } from "zod";

import { defineRpc, rpcMethod } from "@sigla/contract-kit";

/**
 * `apps/server` 的命名入口 `SessionRpc`（ADR-0188 / ADR-0310：bot / strategy → server）的线上契约。实现方是 server 的
 * `WorkerEntrypoint`，调用方经 `createRpcClient` 包 service binding。入参出参都宽进（ADR-0319 §4）：多出来的字段剥掉不拒，
 * 新增字段必须可缺省。各方法的语义见 server 实现与调用方端口（`UserSessionVerifier` / `BotPushSubscriptionCounter` /
 * `UserLastSeenReader` / `StarterAllowanceGrantor` / `TraderLeaderboardReader`）。
 */

const userId = z.string().min(1);
// 可选字段一律 `z.exactOptional`：缺省 = 键不存在（不是值为 undefined），与全仓 `exactOptionalPropertyTypes` 的领域类型对得上。
const isoTime = z.iso.datetime({ offset: true });

const sessionEntitlementSchema = z.object({
  planKey: z.string(),
  accessUntil: isoTime.nullable(),
  version: z.number().int().nonnegative(),
  features: z.record(z.string(), z.number().nullable()),
});

const verifiedSessionSchema = z.object({
  userId,
  walletAddress: z.string(),
  sessionId: z.string(),
  client: z.enum(["mobile", "web", "desktop"]),
  /** 缺省 = 这次没装配上（BILLING_DB 未绑 / 读失败），执行方保留上一次的快照。 */
  entitlement: z.exactOptional(sessionEntitlementSchema),
});

const starterGrantReceiptSchema = z.object({
  grantId: z.string(),
  kind: z.enum(["starter", "starter_deposit_bonus"]),
  amountUsd: z.string(),
  startsAt: isoTime,
  expiresAt: isoTime,
  created: z.boolean(),
});

const traderSearchUserSchema = z.object({
  userId,
  username: z.string(),
  displayName: z.string().nullable(),
  avatar: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("preset"), id: z.literal("default") }),
    z.object({ kind: z.literal("upload"), url: z.string() }),
  ]),
  followerCount: z.number().int().nonnegative(),
  walletAddress: z.exactOptional(z.string()),
});

const traderLeaderboardEntrySchema = z.object({
  address: z.string(),
  leaderboardName: z.string().nullable(),
  user: traderSearchUserSchema.nullable(),
  pnl: z.string(),
  roi: z.string(),
  volume: z.string(),
  accountValue: z.string(),
});

const EXAMPLE_USER = "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c";
const EXAMPLE_SESSION = "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b";
const EXAMPLE_WALLET = "0xabababababababababababababababababababab";
const EXAMPLE_GRANT = "01JD8Z6Q4M2N7P9R3S5T7V9X1Y";

export const sessionRpcContract = defineRpc({
  name: "SessionRpc",
  methods: {
    /** users 会话 Bearer → 所有者身份；无效 / 过期 / 已撤销回 null，用户库没绑抛错。每次直查、不缓存。 */
    verifySession: rpcMethod({
      input: z.object({ bearer: z.string() }),
      output: verifiedSessionSchema.nullable(),
      examples: [
        {
          name: "valid session with entitlement",
          input: { bearer: "s".repeat(43) },
          output: {
            userId: EXAMPLE_USER,
            walletAddress: EXAMPLE_WALLET,
            sessionId: EXAMPLE_SESSION,
            client: "mobile",
            entitlement: {
              planKey: "free",
              accessUntil: null,
              version: 0,
              features: { "bot.routines.max": 20, "strategy.deployments.max": null },
            },
          },
        },
        { name: "invalid session", input: { bearer: "x".repeat(43) }, output: null },
      ],
    }),
    /** bot 建连与每条消息的兜底复验（ADR-0310）：会话仍有效。 */
    verifySessionReference: rpcMethod({
      input: z.object({ userId, sessionId: z.string().min(1) }),
      output: z.boolean(),
      examples: [
        {
          name: "still active",
          input: { userId: EXAMPLE_USER, sessionId: EXAMPLE_SESSION },
          output: true,
        },
      ],
    }),
    /** 策略休眠判定（SIGLA-1879）：用户最近一次用 App 的时刻；没有会话 → null。 */
    lastSeenAt: rpcMethod({
      input: z.object({ userId }),
      output: isoTime.nullable(),
      examples: [
        {
          name: "has sessions",
          input: { userId: EXAMPLE_USER },
          output: "2026-10-20T08:00:00.000Z",
        },
        { name: "no sessions", input: { userId: EXAMPLE_USER }, output: null },
      ],
    }),
    /** 领基础起步额度（ADR-0239 §7）：`requestId` 是幂等键；别的请求领过回原记录（`created = false`）。 */
    claimStarterAllowance: rpcMethod({
      input: z.object({
        userId,
        requestId: z.string(),
        amountOverrideUsd: z.string().nullable(),
      }),
      output: starterGrantReceiptSchema,
      examples: [
        {
          name: "first claim",
          input: { userId: EXAMPLE_USER, requestId: EXAMPLE_GRANT, amountOverrideUsd: null },
          output: {
            grantId: EXAMPLE_GRANT,
            kind: "starter",
            amountUsd: "0.5",
            startsAt: "2026-11-19T00:00:00.000Z",
            expiresAt: "2026-11-26T00:00:00.000Z",
            created: true,
          },
        },
      ],
    }),
    /** 领入金加赠：窗口内且 master 在 HL 有过入金才发，否则 null。 */
    claimStarterDepositBonus: rpcMethod({
      input: z.object({ userId, requestId: z.string() }),
      output: starterGrantReceiptSchema.nullable(),
      examples: [
        {
          name: "deposited",
          input: { userId: EXAMPLE_USER, requestId: EXAMPLE_GRANT },
          output: {
            grantId: EXAMPLE_GRANT,
            kind: "starter_deposit_bonus",
            amountUsd: "0.5",
            startsAt: "2026-11-19T00:00:00.000Z",
            expiresAt: "2026-11-26T00:00:00.000Z",
            created: true,
          },
        },
        {
          name: "no deposit",
          input: { userId: EXAMPLE_USER, requestId: EXAMPLE_GRANT },
          output: null,
        },
      ],
    }),
    /** bot 休眠判定（SIGLA-1664）：活跃 bot 推送订阅数；推送栈没开抛错。 */
    activeBotPushSubscriptions: rpcMethod({
      input: z.object({ userId }),
      output: z.number().int().nonnegative(),
      examples: [{ name: "two devices", input: { userId: EXAMPLE_USER }, output: 2 }],
    }),
    /** Bot 读 Leaderboard（SIGLA-2109）：上游榜单读失败回 null，用户库不可用抛错。 */
    readTraderLeaderboard: rpcMethod({
      input: z.object({
        network: z.enum(["mainnet", "testnet"]),
        window: z.enum(["day", "week", "month", "allTime"]),
        metric: z.enum(["pnl", "roi", "volume"]),
        limit: z.number().int().positive(),
      }),
      output: z.array(traderLeaderboardEntrySchema).nullable(),
      examples: [
        {
          name: "with Sigla identity",
          input: { network: "mainnet", window: "week", metric: "pnl", limit: 5 },
          output: [
            {
              address: EXAMPLE_WALLET,
              leaderboardName: "alice-fund",
              user: {
                userId: EXAMPLE_USER,
                username: "alice",
                displayName: null,
                avatar: { kind: "preset", id: "default" },
                followerCount: 3,
                walletAddress: EXAMPLE_WALLET,
              },
              pnl: "200",
              roi: "0.2",
              volume: "20",
              accountValue: "100000",
            },
          ],
        },
        {
          name: "upstream failed",
          input: { network: "testnet", window: "day", metric: "roi", limit: 10 },
          output: null,
        },
      ],
    }),
  },
});

export type SessionRpcContract = typeof sessionRpcContract;
