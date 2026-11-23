/**
 * 账户读 hooks（perps ui）—— 摘要 / 挂单 / 成交 / funding 的单一出口。
 *
 * SIG-64（ADR-0324 决定 5）：WS 驱动的四条读改为按地址 feed 的视图（`runtime.account.*`，
 * `defineAccountFeed` 内化 WS↔HTTP 互斥与按新鲜度接管兜底），不再写 React Query 缓存。对外形状
 * 沿用旧 React Query 结果的同名字段（`data` / `isLoading` / `isError` / `isSuccess` / `status` /
 * `refetch`），另透出 `freshness`。纯 HTTP 的回看读（订单历史、聚合成交、funding 全量）仍走 React Query。
 * addr 未就绪（未连钱包）时不订、不发匿名 /info 请求。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import {
  demandQueryGates,
  type Address,
  type FeedFreshness,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import type {
  HistoricalOrderEntry,
  UserFill,
  UserFunding,
} from "../../../domain/entities/AccountDto";
import type { AccountSummary } from "../../../domain/entities/AccountSummary";
import { fillFromUserFill, type Fill } from "../../../domain/entities/Fill";
import type { FundingEvent } from "../../../domain/entities/FundingEvent";
import {
  historicalOrderFromEntry,
  type HistoricalOrder,
} from "../../../domain/entities/HistoricalOrder";
import type { Order } from "../../../domain/entities/Order";
import { projectFundingHistoryAll } from "../../../infrastructure/account/perpsAccountFeeds";
import type { PerpsInfoRepository } from "../../../infrastructure/PerpsInfoRepository";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useDisplayStore } from "../market-data/useDisplaySelection";
import {
  toAccountFeedRead,
  useAccountFeedRead,
  useAccountFeedStore,
  type AccountFeedRead,
} from "./accountFeedRead";

/** 资金费读范围：`recent` = 交易页最近一页；`all` = Portfolio View All 全量（SIGLA-1248）。 */
export type FundingHistoryScope = "recent" | "all";

export function useAccountSummary(
  addr: Address | undefined,
  demand: MarketDataDemand,
): AccountFeedRead<AccountSummary> {
  return useAccountFeedRead(usePerpsRuntime().account.summary, addr, demand);
}

const NO_POSITION_COINS: readonly string[] = [];
/** 未连钱包时持仓币集合的空视图（身份恒定）。 */
const EMPTY_SUMMARY_VIEW = {
  getState: () => ({ data: undefined as AccountSummary | undefined }),
  subscribe: () => () => undefined,
};

/**
 * 持仓币集合：数据需求在就自己持有账户摘要 feed（WS + 断流兜底），不依赖某个屏恰好在场。
 *
 * 只按 `data` 决定订阅，**不**吃 `display` 的展示闸——调用方是只持有、不渲染的常驻租约，要的恰恰是
 * 「币集合变了就重渲一次」；切片走浅比较，账户每帧推送但币集合不变时引用不变，不会重渲。
 */
export function useAccountPositionCoins(
  addr: Address | undefined,
  demand: MarketDataDemand,
): readonly string[] {
  const feed = usePerpsRuntime().account.summary;
  useAccountFeedStore(feed, addr, { data: demand.data, display: false });
  // 只持有不展示 ⇒ 展示层不合帧也不通知；币集合要跟着帧变，故直接订接收层。
  return useDisplayStore(
    addr ? feed.receivedFor(addr) : EMPTY_SUMMARY_VIEW,
    (state) => state.data?.positions.map((position) => position.coin) ?? NO_POSITION_COINS,
    true,
  );
}

export function useOpenOrders(
  addr: Address | undefined,
  demand: MarketDataDemand,
): AccountFeedRead<ReadonlyArray<Order>> {
  return useAccountFeedRead(usePerpsRuntime().account.openOrders, addr, demand);
}

/**
 * 订单历史（HL `historicalOrders`，每个状态事件一条）。低频回看场景按 tab 需求走一次 REST，
 * 不进账户 feed（升级路径：WS `userHistoricalOrders` event 同形，将来要实时就照其余四条迁成 feed）。
 */
export function useOrderHistory(addr: Address | undefined, demand: MarketDataDemand) {
  const { info } = usePerpsRuntime();
  return useQuery<ReadonlyArray<HistoricalOrderEntry>, Error, ReadonlyArray<HistoricalOrder>>({
    queryKey: ["perps", "orderHistory", addr, info],
    queryFn: ({ signal }) => {
      if (!addr) throw new Error("useOrderHistory: no address");
      return info.getHistoricalOrders(addr, signal);
    },
    // 读边界归一化 + 防御性按状态时间倒序（HL 已倒序返回，不依赖）。
    select: (entries) =>
      entries.map(historicalOrderFromEntry).sort((a, b) => b.statusTimestamp - a.statusTimestamp),
    ...demandQueryGates(demand, addr !== undefined),
    refetchInterval: false,
  });
}

/** funding 全量（Portfolio View All）的 REST key；最近一页走 feed，不占 React Query。 */
function fundingAllQueryKey(addr: Address | undefined, info: PerpsInfoRepository) {
  return ["perps", "userFunding", "all", addr, info] as const;
}

const NO_FUNDINGS: ReadonlyArray<UserFunding> = [];
/** 未连钱包时 funding wire 的空视图（身份恒定）。 */
const EMPTY_FUNDINGS_VIEW = {
  getState: () => ({ wire: undefined as ReadonlyArray<UserFunding> | undefined }),
  subscribe: () => () => undefined,
};

/**
 * 资金费历史（REST + WS `userFundings` 并集合并，见 CONTEXT.md「资金费历史」词条）。
 *
 * `scope`：`recent`（缺省，交易页）= 最近一页，即 `userFundings` feed 本身；`all`（Portfolio View All，
 * SIGLA-1248）= 账户首条起的全量 REST（500 条/段读，只在宿主显式要求时才发、不轮询），读时并上 feed
 * 的 WS 增量——全量 cache 不被写，派生在读侧。
 */
export function useFundingHistory(
  addr: Address | undefined,
  demand: MarketDataDemand,
  scope: FundingHistoryScope = "recent",
): AccountFeedRead<ReadonlyArray<FundingEvent>> {
  const { info, account } = usePerpsRuntime();
  const recent = useAccountFeedRead(account.userFundings, addr, demand);
  // 持有已由上一行声明；这里只多切一片 wire（全量并集要按 DTO 去重）。
  const recentWire = useDisplayStore(
    addr ? account.userFundings.storeFor(addr) : EMPTY_FUNDINGS_VIEW,
    (state) => state.wire ?? NO_FUNDINGS,
    demand.display,
  );
  const wantsAll = scope === "all";
  const all = useQuery<ReadonlyArray<UserFunding>>({
    queryKey: fundingAllQueryKey(addr, info),
    queryFn: () => {
      if (!addr) throw new Error("useFundingHistory: no address");
      return info.getUserFundingAll(addr);
    },
    ...demandQueryGates(demand, addr !== undefined && wantsAll),
    // 全量读是几十段顺序请求，不轮询重走（WS 增量由 feed 并入）。
    refetchInterval: false,
    refetchOnWindowFocus: false,
  });
  if (!wantsAll) return recent;
  return fromQuery(
    all,
    all.data === undefined ? undefined : projectFundingHistoryAll(all.data, recentWire),
    recent.freshness,
  );
}

/**
 * 成交。缺省走 `userFills` feed（WS 追加流 + 断流 10s 兜底）；`aggregateByTime` 是 HL 按时间聚合的
 * REST 视图（无 WS 同形源），仍走 React Query、不轮询。
 */
export function useUserFills(
  addr: Address | undefined,
  demand: MarketDataDemand,
  aggregateByTime = false,
): AccountFeedRead<ReadonlyArray<Fill>> {
  const { info, account } = usePerpsRuntime();
  // 聚合视图同样持有成交 feed（旧实现即如此）：它的新鲜度如实说明「这个账户的成交推送是否还活着」。
  const streamed = useAccountFeedRead(account.userFills, addr, demand);
  const aggregated = useQuery<ReadonlyArray<UserFill>, Error, ReadonlyArray<Fill>>({
    queryKey: ["perps", "userFills", addr, info, "aggregated"],
    queryFn: () => {
      if (!addr) throw new Error("useUserFills: no address");
      return info.getUserFills(addr, true);
    },
    // 读边界归一化成 Fill 读模型。
    select: (fills) => fills.map(fillFromUserFill),
    ...demandQueryGates(demand, addr !== undefined && aggregateByTime),
    refetchInterval: false,
  });
  if (!aggregateByTime) return streamed;
  return fromQuery(aggregated, aggregated.data, streamed.freshness);
}

/** 纯 REST 读（funding 全量 / 聚合成交）折成同一对外形状；新鲜度借同账户推送流的。 */
function fromQuery<T>(
  query: Pick<UseQueryResult<unknown>, "isLoading" | "isError" | "refetch">,
  data: T | undefined,
  freshness: FeedFreshness,
): AccountFeedRead<T> {
  return toAccountFeedRead(
    {
      isLoading: query.isLoading,
      isError: query.isError,
      freshness,
      refetch: () => query.refetch().then(() => undefined),
    },
    data,
  );
}
