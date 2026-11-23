/**
 * perpsAccountFeeds —— perps 账户五条链（摘要 / 挂单 / 成交 / funding / Active TWAP）的按地址 feed
 * （ADR-0129 决策 3 · ADR-0324 决定 5，SIG-64）。
 *
 * 机制（retain/release refcount · rAF 合帧 · display 需求闸 · WS↔HTTP 互斥 · 按 transport 新鲜度接管
 * HTTP 兜底 · 退避与判错门 · 写后回读）全部由 kernel 的 `defineAccountFeed` 内化；本文件只声明每条链的
 * 领域部分：订哪条流、新鲜度看哪条 raw key、兜底读哪个端点、帧怎么并进载荷。
 *
 * 取代旧的 `useAccountStream`（zustand 健康 store + `setQueryData` 写 React Query 缓存）：旧健康判据
 * 按地址合并，`spotState` / `openOrders` 帧能给断掉的 `clearinghouseState` 续命，摘要的 HTTP 兜底不启动。
 * 现在每条链的新鲜度只看自己的 raw key；摘要是 perp + spot 复合，取两路最差态。
 *
 * 帧到达即归一化成读模型（一帧一次）：下游拿到的是成品，render 期零构造。快照 channel（挂单 /
 * Active TWAP）每 ~5s 推一份全量，与上一帧逐字相同就沿用上一帧载荷——身份不变，订阅方不空转重渲。
 */
import {
  defineAccountFeed,
  type AccountFeed,
  type AccountFeedStatus,
  type Address,
} from "@sigla/shared-kernel";

import { mergeFills, mergeFundings } from "../../domain/calculators/accountLedgerMerge";
import type {
  OpenOrder,
  TwapActive,
  UserFill,
  UserFunding,
} from "../../domain/entities/AccountDto";
import type { AccountSummary } from "../../domain/entities/AccountSummary";
import { fillFromUserFill, type Fill } from "../../domain/entities/Fill";
import { fundingEventFromDto, type FundingEvent } from "../../domain/entities/FundingEvent";
import { orderFromOpenOrder, type Order } from "../../domain/entities/Order";
import { twapOrderFromActive, type TwapOrder } from "../../domain/entities/TwapOrder";
import type { PerpsInfoRepository } from "../PerpsInfoRepository";
import type { PerpsSubscriptionRepository } from "../PerpsSubscriptionRepository";

/** 摘要 / 挂单断流时的 HTTP 兜底节奏（两条都是 ~5s 周期 channel）。 */
const SNAPSHOT_FALLBACK_POLL_MS = 5_000;
/** 成交断流兜底节奏（事件 channel，沿用旧的 10s）。 */
const FILLS_FALLBACK_POLL_MS = 10_000;
/** funding 每小时才结算一次，断流兜底 60s 足够。 */
const FUNDINGS_FALLBACK_POLL_MS = 60_000;

/** 读模型载荷；`data === undefined` = 还没有任何一份。状态位（isLoading / isError / freshness）归原语。 */
export interface PerpsAccountPayload<T> {
  readonly data: T | undefined;
}

/** 载荷之外还留着 wire：快照 channel 判「与上一帧逐字相同」、追加流按 DTO 去重合并都要它。 */
export interface PerpsAccountWirePayload<Wire, T> extends PerpsAccountPayload<T> {
  readonly wire: Wire | undefined;
}

export type PerpsAccountFeedState<T> = PerpsAccountPayload<T> & AccountFeedStatus;

export type AccountSummaryFeedState = PerpsAccountFeedState<AccountSummary>;
export type OpenOrdersFeedState = PerpsAccountWirePayload<
  ReadonlyArray<OpenOrder>,
  ReadonlyArray<Order>
> &
  AccountFeedStatus;
export type UserFillsFeedState = PerpsAccountWirePayload<
  ReadonlyArray<UserFill>,
  ReadonlyArray<Fill>
> &
  AccountFeedStatus;
export type UserFundingsFeedState = PerpsAccountWirePayload<
  ReadonlyArray<UserFunding>,
  ReadonlyArray<FundingEvent>
> &
  AccountFeedStatus;
export type TwapStatesFeedState = PerpsAccountWirePayload<
  ReadonlyArray<TwapActive>,
  ReadonlyArray<TwapOrder>
> &
  AccountFeedStatus;

export interface PerpsAccountFeeds {
  /** 账户摘要（perp `clearinghouseState` + spot `spotState` 复合，新鲜度取两路最差态）。 */
  readonly summary: AccountFeed<AccountSummaryFeedState>;
  /** 当前挂单（`openOrders`，~5s 全量快照）。 */
  readonly openOrders: AccountFeed<OpenOrdersFeedState>;
  /** 成交（`userFills` 追加流：首帧快照替换、增量按 tid 去重前插）。 */
  readonly userFills: AccountFeed<UserFillsFeedState>;
  /** 资金费最近一页（`userFundings` 追加流：恒并集合并）。全量 scope 归读 hook 的一次性 REST。 */
  readonly userFundings: AccountFeed<UserFundingsFeedState>;
  /** Active TWAP（`twapStates`，纯 WS、每帧全量，无 HTTP 源）。 */
  readonly twapStates: AccountFeed<TwapStatesFeedState>;
}

/** 两份 wire 快照逐字相同（同一解码器产出的纯 JSON DTO，字段序稳定）。 */
function sameWire(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function warnStreamFailure(channel: string): (error: unknown) => void {
  // 诊断日志走英文（面向控制台、不进 i18n）。兜底切换由原语负责，这里只负责不静默。
  return (error) => {
    console.warn(`[perps] ${channel} subscription failed; falling back to HTTP polling`, error);
  };
}

/** 快照 channel 的 reduce：与上一帧逐字相同沿用旧载荷，否则归一化整份替换。 */
function replaceSnapshot<Wire, T>(
  prev: PerpsAccountWirePayload<Wire, T>,
  wire: Wire,
  toView: (wire: Wire) => T,
): PerpsAccountWirePayload<Wire, T> {
  if (prev.wire !== undefined && sameWire(prev.wire, wire)) return prev;
  return { wire, data: toView(wire) };
}

export function createPerpsAccountFeeds(deps: {
  readonly sub: PerpsSubscriptionRepository;
  readonly info: PerpsInfoRepository;
}): PerpsAccountFeeds {
  const { sub, info } = deps;

  const summary = defineAccountFeed<AccountSummary, PerpsAccountPayload<AccountSummary>>({
    initial: () => ({ data: undefined }),
    subscribe: (address, push, onError) => sub.subscribeAccountSummary(address, push, onError),
    // 🔴 复合：一路断流整体不新鲜，spot 帧续不了 perp 的命（SIG-64 修的那条缺陷）。
    freshness: (address) => sub.accountSummaryFreshness(address),
    // 每帧都是 unified 口径的全量摘要（WS 两路合并 / HTTP getAccountState 同形），整份替换。
    reduce: (_prev, frame) => ({ data: frame }),
    fallback: {
      load: (address: Address) => info.getAccountState(address),
      pollMs: SNAPSHOT_FALLBACK_POLL_MS,
    },
    onStreamError: warnStreamFailure("clearinghouseState/spotState"),
  });

  const openOrders = defineAccountFeed<
    ReadonlyArray<OpenOrder>,
    PerpsAccountWirePayload<ReadonlyArray<OpenOrder>, ReadonlyArray<Order>>
  >({
    initial: () => ({ wire: undefined, data: undefined }),
    subscribe: (address, push, onError) => sub.subscribeOpenOrders(address, push, onError),
    freshness: (address) => sub.openOrdersFreshness(address),
    reduce: (prev, frame) =>
      replaceSnapshot(prev, frame, (orders) => orders.map(orderFromOpenOrder)),
    fallback: {
      load: (address: Address) => info.getOpenOrders(address),
      pollMs: SNAPSHOT_FALLBACK_POLL_MS,
    },
    onStreamError: warnStreamFailure("openOrders"),
  });

  const userFills = defineAccountFeed<
    UserFill,
    PerpsAccountWirePayload<ReadonlyArray<UserFill>, ReadonlyArray<Fill>>
  >({
    mode: "append",
    initial: () => ({ wire: undefined, data: undefined }),
    subscribe: (address, push, onError) => sub.subscribeUserFills(address, push, onError),
    freshness: (address) => sub.userFillsFreshness(address),
    // 快照（WS 首帧 / HTTP 兜底）替换，增量按 tid 去重前插。
    reduce: (prev, batch) => {
      const wire = mergeFills(prev.wire, batch.items, batch.isSnapshot);
      return { wire, data: wire.map(fillFromUserFill) };
    },
    fallback: {
      load: (address: Address) => info.getUserFills(address),
      pollMs: FILLS_FALLBACK_POLL_MS,
    },
    onStreamError: warnStreamFailure("userFills"),
  });

  const userFundings = defineAccountFeed<
    UserFunding,
    PerpsAccountWirePayload<ReadonlyArray<UserFunding>, ReadonlyArray<FundingEvent>>
  >({
    mode: "append",
    initial: () => ({ wire: undefined, data: undefined }),
    // channel 不透传 isSnapshot：本账本快照与增量并入规则相同（恒并集），统一按增量交给 reduce。
    subscribe: (address, push, onError) =>
      sub.subscribeUserFundings(address, (rows) => push(rows, false), onError),
    freshness: (address) => sub.userFundingsFreshness(address),
    // 不可变账本：快照与增量一律并集（time+coin 去重、倒序），WS 快照不盖 REST 窗口。
    reduce: (prev, batch) => {
      const wire = mergeFundings(prev.wire, batch.items);
      return { wire, data: wire.map(fundingEventFromDto) };
    },
    fallback: {
      load: (address: Address) => info.getUserFunding(address),
      pollMs: FUNDINGS_FALLBACK_POLL_MS,
    },
    onStreamError: warnStreamFailure("userFundings"),
  });

  const twapStates = defineAccountFeed<
    ReadonlyArray<TwapActive>,
    PerpsAccountWirePayload<ReadonlyArray<TwapActive>, ReadonlyArray<TwapOrder>>
  >({
    initial: () => ({ wire: undefined, data: undefined }),
    subscribe: (address, push, onError) => sub.subscribeTwapStates(address, push, onError),
    freshness: (address) => sub.twapStatesFreshness(address),
    // 每帧全量推送，整体替换（无 HTTP 源，故无 fallback）。
    reduce: (prev, frame) =>
      replaceSnapshot(prev, frame, (active) => active.map(twapOrderFromActive)),
    onStreamError: (error) => {
      console.warn("[perps] twapStates subscription failed", error);
    },
  });

  return { summary, openOrders, userFills, userFundings, twapStates };
}

/** {@link projectFundingHistoryAll} 的身份缓存：按 REST 全量数组挂，跟着 React Query 缓存一起被回收。 */
const fundingHistoryAllCache = new WeakMap<
  ReadonlyArray<UserFunding>,
  { readonly recent: ReadonlyArray<UserFunding>; readonly events: ReadonlyArray<FundingEvent> }
>();

/**
 * funding 全量视图（Portfolio View All，SIGLA-1248）：REST 全量 ∪ `userFundings` feed 的 wire（WS 增量），
 * 归一化成读模型。按两份输入的身份缓存——同一对输入只算一次、交回同一个数组，读 hook 每次 render
 * 只做身份比较（ADR-0129：hook 函数体不是计算场所）。
 */
export function projectFundingHistoryAll(
  all: ReadonlyArray<UserFunding>,
  recent: ReadonlyArray<UserFunding>,
): ReadonlyArray<FundingEvent> {
  const cached = fundingHistoryAllCache.get(all);
  if (cached !== undefined && cached.recent === recent) return cached.events;
  const events = mergeFundings(all, recent, Infinity).map(fundingEventFromDto);
  fundingHistoryAllCache.set(all, { recent, events });
  return events;
}
