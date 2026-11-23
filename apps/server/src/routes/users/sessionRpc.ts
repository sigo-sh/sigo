import { WorkerEntrypoint } from "cloudflare:workers";

import type { StarterGrantReceipt } from "@sigla/bot/server";
import { parseRpcInput, type RpcContract, type RpcInput } from "@sigla/contract-kit";
import type { TraceCarrier, TracedRpc } from "@sigla/observability";
import { withRpcSpan } from "@sigla/observability/cloudflare";
import { sessionRpcContract, type SessionRpcContract } from "@sigla/users/contract";
import {
  createD1UserRepository,
  createSessionReferences,
  createUserActivityReader,
  findTraderAddressLookup,
  userCredentials,
  verifySession,
  type TraderLeaderboardEntry,
  type VerifiedSession,
} from "@sigla/users/server";

import type { Env } from "../../bindings";
import { sessionEntitlementFor } from "../billing/sessionEntitlement";
import { claimStarterAllowanceFor, claimStarterDepositBonusFor } from "../billing/starterAllowance";
import { notificationsRuntime } from "../notifications/notificationsServer";
import { avatarUrlResolver } from "./avatarStorage";
import { followCountSource } from "./followCounts";
import { readTraderLeaderboard } from "./traderLeaderboard";
import { rankLeaderboardTraders } from "./traderLeaderboardRanking";

/**
 * 会话验证 RPC 命名入口（ADR-0188；bot → server 方向，反方向 server → bot 只推会话撤销，见 ADR-0310）。`apps/bot` 用它把
 * mobile 带来的 users 会话 Bearer 换成 `{ userId, walletAddress }`；`USER_DB` 只绑本 Worker。
 * 每次直查、不缓存：撤销 / 过期立即生效。用户库没绑时抛错，由调用方回 503，
 * 不伪装成「会话无效」。
 *
 * SIGLA-1664 起另答 bot 休眠判定要的「活跃 bot 推送订阅数」（`BotPushSubscriptionCounter`）：同一条 bot → server binding，不另开入口。
 * SIGLA-1879 起另答策略休眠判定要的「用户最近一次用 App 的时刻」（`UserLastSeenReader`，strategy → server 同理）。
 * SIGLA-1947 起另答起步额度领取（`StarterAllowanceGrantor`，ADR-0239 §7）：发放记录在 BILLING_DB，所有者 DO 据回执建桶。
 *
 * 线上契约是 `@sigla/users/contract` 的 `sessionRpcContract`（ADR-0319，SIG-73）：每个方法收一个对象入参，宽进（未知字段剥掉，
 * 缺必填抛 `ContractInputError`），末位是调用方的 `TraceCarrier`（ADR-0317 §4），方法体在它的 trace 下开 span；
 * `TracedRpc<SessionRpc>` 在 tsc 层面拦住漏了 carrier 的方法。调用方经 `createRpcClient` 包 binding、宽松解析出参。
 */
type Input<K extends keyof SessionRpcContract["methods"]> = RpcInput<SessionRpcContract, K>;

export class SessionRpc
  extends WorkerEntrypoint<Env>
  implements RpcContract<SessionRpcContract>, TracedRpc<SessionRpc>
{
  verifySession(
    input: Input<"verifySession">,
    trace: TraceCarrier,
  ): Promise<VerifiedSession | null> {
    return withRpcSpan(trace, "SessionRpc.verifySession", () =>
      this.verifySessionNow(parseRpcInput(sessionRpcContract, "verifySession", input).bearer),
    );
  }

  private async verifySessionNow(bearer: string): Promise<VerifiedSession | null> {
    if (!this.env.USER_DB) throw new Error("USER_DB_UNAVAILABLE");
    const repository = createD1UserRepository(
      this.env.USER_DB.withSession("first-primary"),
      avatarUrlResolver(this.env),
      followCountSource(this.env),
    );
    const session = await verifySession(
      { repository, credentials: userCredentials },
      bearer,
      Date.now(),
    );
    if (session === null) return null;
    // 权益随会话下发（ADR-0236 决策 13）：读不到时字段缺省，执行方保留上一次的快照。
    const entitlement = await sessionEntitlementFor(this.env, session.userId);
    return entitlement === undefined ? session : { ...session, entitlement };
  }

  /** bot 建连与每条消息的兜底复验（ADR-0310）：会话仍有效。每次直查、不缓存。 */
  verifySessionReference(
    input: Input<"verifySessionReference">,
    trace: TraceCarrier,
  ): Promise<boolean> {
    return withRpcSpan(trace, "SessionRpc.verifySessionReference", async () => {
      const { userId, sessionId } = parseRpcInput(
        sessionRpcContract,
        "verifySessionReference",
        input,
      );
      if (!this.env.USER_DB) throw new Error("USER_DB_UNAVAILABLE");
      return createSessionReferences(this.env.USER_DB.withSession("first-primary")).active(
        userId,
        sessionId,
        new Date().toISOString(),
      );
    });
  }

  /** 策略的休眠判定（SIGLA-1879）：用户最近一次用 App 的时刻；用户库不可用时抛错（策略据此不判休眠）。 */
  lastSeenAt(input: Input<"lastSeenAt">, trace: TraceCarrier): Promise<string | null> {
    return withRpcSpan(trace, "SessionRpc.lastSeenAt", async () => {
      const { userId } = parseRpcInput(sessionRpcContract, "lastSeenAt", input);
      if (!this.env.USER_DB) throw new Error("USER_DB_UNAVAILABLE");
      return createUserActivityReader(this.env.USER_DB.withSession("first-primary")).lastSeenAt(
        userId,
      );
    });
  }

  /**
   * 领基础起步额度：每个 `user_id` 终身一次；`requestId`（DO 生成的 ULID）是幂等键、即新发那笔的 id，别的请求领过的回原记录
   *（`created = false`）。BILLING_DB 没绑时抛错。
   */
  claimStarterAllowance(
    input: Input<"claimStarterAllowance">,
    trace: TraceCarrier,
  ): Promise<StarterGrantReceipt> {
    return withRpcSpan(trace, "SessionRpc.claimStarterAllowance", () => {
      const { userId, requestId, amountOverrideUsd } = parseRpcInput(
        sessionRpcContract,
        "claimStarterAllowance",
        input,
      );
      return claimStarterAllowanceFor(this.env, userId, requestId, amountOverrideUsd);
    });
  }

  /** 领入金加赠：窗口内且 master 在 HL 有过入金才发，否则 null 不落行；已领回原记录。HL 读失败抛错。 */
  claimStarterDepositBonus(
    input: Input<"claimStarterDepositBonus">,
    trace: TraceCarrier,
  ): Promise<StarterGrantReceipt | null> {
    return withRpcSpan(trace, "SessionRpc.claimStarterDepositBonus", () => {
      const { userId, requestId } = parseRpcInput(
        sessionRpcContract,
        "claimStarterDepositBonus",
        input,
      );
      return claimStarterDepositBonusFor(this.env, userId, requestId);
    });
  }

  /** 推送栈没开（mainnet 未开放等）时抛错，bot 据此不判「零订阅」。 */
  activeBotPushSubscriptions(
    input: Input<"activeBotPushSubscriptions">,
    trace: TraceCarrier,
  ): Promise<number> {
    return withRpcSpan(trace, "SessionRpc.activeBotPushSubscriptions", () => {
      const { userId } = parseRpcInput(sessionRpcContract, "activeBotPushSubscriptions", input);
      return notificationsRuntime(this.env).subscriptions.countActiveBotSubscriptions(userId);
    });
  }

  /**
   * Bot 读 Leaderboard（SIGLA-2109）：复用搜索 / 推荐的榜单缓存与系统账户排除，叠加 Sigla 公开身份。
   * 隐私过滤只在这里做一次；上游榜单读失败返回 null，用户库不可用时抛错（bot 回结构化 `connector_unavailable`）。
   */
  readTraderLeaderboard(
    input: Input<"readTraderLeaderboard">,
    trace: TraceCarrier,
  ): Promise<readonly TraderLeaderboardEntry[] | null> {
    return withRpcSpan(trace, "SessionRpc.readTraderLeaderboard", async () => {
      const query = parseRpcInput(sessionRpcContract, "readTraderLeaderboard", input);
      if (!this.env.USER_DB) throw new Error("USER_DB_UNAVAILABLE");
      const repository = createD1UserRepository(
        this.env.USER_DB.withSession("first-primary"),
        avatarUrlResolver(this.env),
        followCountSource(this.env),
      );
      return rankLeaderboardTraders(query, {
        readLeaderboard: () => readTraderLeaderboard(query.network, Date.now()),
        lookupAddresses: (addresses) => findTraderAddressLookup(repository, addresses),
      });
    });
  }
}
