/**
 * VaultAccountActivityRepository —— Vault Account State 流水侧（挂单 / 订单历史 / TWAP / 成交 / 资金费）的
 * 多地址读 ACL。
 *
 * - 挂单：只走 WS per-user `openOrders` 订阅（SIGLA-983 编排决策 6；不走 info 查询）。订阅帧即全量快照。
 * - 运行中 TWAP：WS per-user `twapStates`（HL 无 HTTP 源）。
 * - 订单历史 / TWAP 历史 / TWAP 子单成交：info `historicalOrders` / `twapHistory` / `userTwapSliceFills`，
 *   每个被观察地址各一次。
 * - 成交：info `userFills`（每地址至多 2000 条）作首帧 + WS `userFills` 增量（WS 快照每地址只有 30 条，
 *   2026-10-05 mainnet 实测，不能当首帧）。Aggregate 开关同时作用于两侧（`aggregateByTime`）。
 * - 资金费：info `userFunding`（最近窗口，见 {@link VaultAccountActivityRepository.readFundingHistory}）作首帧
 *   + WS `userFundings` 增量（WS 快照每地址 100 条）。
 * - 出入金（Deposits and Withdrawals）：info `userNonFundingLedgerUpdates`，**只读 vault 自身**一个地址
 *   （编排决策 5），最近窗口见 {@link VaultAccountActivityRepository.readLedgerUpdates}。
 *
 * WS 经壳注入的 shared-kernel `HyperliquidTransport` 走**同一条连接**、按 key refcount——key 与 perps 的
 * 账户订阅同形（`openOrders:<addr>` / `twapStates:<addr>` / `userFills:<addr>` / `userFundings:<addr>`），
 * 同一地址被两处观察时复用一份底层订阅。以**后台**订阅申请名额（给自身账户留一个 unique user）。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 *
 * WS `lost`（配额挂起 / 非瞬时失效，ADR-0324 决定 2 / 5）时的处置（REST 权重出自
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits ，
 * IP 预算 1200 / 分钟）：
 * - 挂单：改 HTTP 轮询 info `frontendOpenOrders`（「All other documented info requests have weight 20」），
 *   10s 一次 ⇒ 每地址 120 / 分钟（IP 预算 10%）；不按 WS 的 5s 节奏，免得两三个地址就吃掉三成预算。
 *   WS 订阅照留，挂起被放行后首个 WS 帧到即停轮询。
 * - 运行中 TWAP：HL 无 info 源，只经 {@link VaultAccountActivityRepository.freshnessOf} 透出 `lost`。
 * - 成交 / 资金费：HTTP 首帧已有（`readFills` / `readFundingHistory`），只缺 WS 增量；不轮询——`userFills` /
 *   `userFunding` 除基础权重 20 外还「additional rate limit weight per 20 items returned」，HLP 一个地址
 *   2000 条成交一轮就上百权重。只透出 `lost`，由读方决定是否提示 / 重取。
 */
import {
  readRecentTimeRange,
  type Address,
  type FreshnessSource,
  type HyperliquidRealtime,
  type HyperliquidTransport,
  type RawSubscription,
  type SubscriptionLossOptions,
  type TimeRangePage,
  type Unsubscribe,
} from "@sigla/shared-kernel";

import type {
  VaultActiveTwap,
  VaultFill,
  VaultFunding,
  VaultHistoricalOrder,
  VaultHistoryRead,
  VaultOpenOrdersFrame,
  VaultTwapHistoryEntry,
} from "../domain/VaultAccountActivity";
import type { VaultLedgerUpdate } from "../domain/VaultLedgerUpdate";
import { HttpFallbackPolls } from "./account/httpFallbackPolls";
import {
  decodeVaultActiveTwaps,
  decodeVaultFillsFrame,
  decodeVaultFundingHistory,
  decodeVaultFundingsFrame,
  decodeVaultHistoricalOrders,
  decodeVaultOpenOrdersFrame,
  decodeVaultTwapHistory,
  decodeVaultTwapSliceFills,
  decodeVaultUserFills,
} from "./vaultActivityWire";
import { decodeVaultLedgerUpdates } from "./vaultLedgerUpdateWire";

export interface VaultActivityInfoClient {
  frontendOpenOrders(params: { readonly user: Address }): Promise<unknown>;
  historicalOrders(params: { readonly user: Address }): Promise<unknown>;
  twapHistory(params: { readonly user: Address }): Promise<unknown>;
  userTwapSliceFills(params: { readonly user: Address }): Promise<unknown>;
  userFills(params: {
    readonly user: Address;
    readonly aggregateByTime?: boolean;
  }): Promise<unknown>;
  userFunding(params: {
    readonly user: Address;
    readonly startTime: number;
    readonly endTime?: number;
  }): Promise<unknown>;
  userNonFundingLedgerUpdates(params: {
    readonly user: Address;
    readonly startTime?: number;
    readonly endTime?: number | null;
  }): Promise<unknown>;
}

type VaultActivitySubscriptionClient = Pick<
  HyperliquidRealtime["subscriptionClient"],
  "openOrders" | "twapStates" | "userFills" | "userFundings"
>;

/**
 * WS 流 → 每帧解码结果：挂单快照（`openOrders`）/ 运行中 TWAP（`twapStates`）——每帧即全量，替换；
 * 成交（`userFills` / Aggregate 版 `userFillsAggregated`）/ 资金费（`userFundings`）——追加流，求并集。
 */
export interface VaultActivityStreamFrames {
  readonly openOrders: VaultOpenOrdersFrame;
  readonly twapStates: readonly VaultActiveTwap[];
  readonly userFills: readonly VaultFill[];
  readonly userFillsAggregated: readonly VaultFill[];
  readonly userFundings: readonly VaultFunding[];
}

export type VaultActivityStream = keyof VaultActivityStreamFrames;

const STREAM_DECODERS: {
  readonly [K in VaultActivityStream]: (
    address: Address,
    raw: unknown,
  ) => VaultActivityStreamFrames[K] | null;
} = {
  openOrders: decodeVaultOpenOrdersFrame,
  twapStates: decodeVaultActiveTwaps,
  userFills: decodeVaultFillsFrame,
  userFillsAggregated: decodeVaultFillsFrame,
  userFundings: decodeVaultFundingsFrame,
};

/**
 * 资金费回看窗口：与交易页 Funding History 同为 7 天（perps `FUNDING_HISTORY_WINDOW_MS`）。
 * HL `userFunding` 单次至多 500 条、按时间**升序**从 startTime 截——HLP component 每小时 177 条，
 * 直接查 7 天只拿到一周前最旧的 3 小时（2026-10-05 mainnet 实测）。
 */
const FUNDING_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
/** HL 时间范围类 info 响应的单页上限（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#pagination）。 */
const HL_TIME_RANGE_PAGE_LIMIT = 500;
/** 新近段反向回看的首个窗口（资金费每小时结算一次），之后逐次翻倍。 */
const FUNDING_RECENT_SPAN_MS = 60 * 60 * 1000;
/** 每地址至少凑齐这么多条最近的资金费（= 一页），即可停止往更早回看。 */
const FUNDING_RECENT_TARGET = HL_TIME_RANGE_PAGE_LIMIT;
/**
 * info `userFills` 每地址至多返回最近 2000 条
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-fills）。
 */
const HL_USER_FILLS_LIMIT = 2000;
/**
 * info `userNonFundingLedgerUpdates` 单次至多 2000 条、按时间升序从 startTime 截（2026-10-05 mainnet 实测：
 * HLP 自身账本查 90 天回 2000 条，覆盖的是 07-07 ~ 07-30，最近两个月全丢）。
 */
const HL_LEDGER_PAGE_LIMIT = 2000;
/** 出入金反向回看的首个窗口：HLP 每天约 90 条出入金（2026-10-05 实测），1 天起翻倍约 5 次凑满一页。 */
const LEDGER_RECENT_SPAN_MS = 24 * 60 * 60 * 1000;

/** 挂单 HTTP 降级的轮询周期（权重核算见文件头）。 */
const OPEN_ORDERS_POLL_MS = 10_000;

function streamKey(stream: VaultActivityStream, address: Address): string {
  return `${stream}:${address}`;
}

function lastWireTime(raw: readonly unknown[]): number | null {
  const last: unknown = raw[raw.length - 1];
  if (typeof last !== "object" || last === null) return null;
  const time = (last as Record<string, unknown>)["time"];
  return typeof time === "number" ? time : null;
}

/** 多地址并发读：任一地址不成形即 reject——缺一个 component 的合并表是错表，不是少几行。 */
async function readEach<T>(
  addresses: readonly Address[],
  fetch: (address: Address) => Promise<unknown>,
  decode: (address: Address, raw: unknown) => T | null,
  label: string,
): Promise<readonly T[]> {
  return Promise.all(
    addresses.map(async (address) => {
      const decoded = decode(address, await fetch(address));
      if (decoded === null) throw new Error(`Malformed ${label} for ${address}`);
      return decoded;
    }),
  );
}

export class VaultAccountActivityRepository {
  private readonly info: VaultActivityInfoClient;
  private readonly transport: HyperliquidTransport;
  private readonly subscriptions: VaultActivitySubscriptionClient;
  /** 挂单 WS `lost` 期间的 HTTP 轮询（按 transport key 登记）。 */
  private readonly polls = new HttpFallbackPolls();

  constructor(deps: {
    readonly info: VaultActivityInfoClient;
    readonly transport: HyperliquidTransport;
    readonly subscriptionClient: VaultActivitySubscriptionClient;
  }) {
    this.info = deps.info;
    this.transport = deps.transport;
    this.subscriptions = deps.subscriptionClient;
  }

  /** 按地址返回订单历史（与入参同序）。 */
  readOrderHistory(
    addresses: readonly Address[],
  ): Promise<readonly (readonly VaultHistoricalOrder[])[]> {
    return readEach(
      addresses,
      (user) => this.info.historicalOrders({ user }),
      decodeVaultHistoricalOrders,
      "historicalOrders",
    );
  }

  readTwapHistory(
    addresses: readonly Address[],
  ): Promise<readonly (readonly VaultTwapHistoryEntry[])[]> {
    return readEach(
      addresses,
      (user) => this.info.twapHistory({ user }),
      decodeVaultTwapHistory,
      "twapHistory",
    );
  }

  readTwapSliceFills(addresses: readonly Address[]): Promise<readonly (readonly VaultFill[])[]> {
    return readEach(
      addresses,
      (user) => this.info.userTwapSliceFills({ user }),
      decodeVaultTwapSliceFills,
      "userTwapSliceFills",
    );
  }

  /**
   * 按地址返回成交（与入参同序；`aggregate` = HL `aggregateByTime`，即官方 Aggregate 开关）。到顶（2000 条）
   * 的地址带覆盖下沿 = 其最早一条的时间（返回按时间倒序，末条即最早）。
   */
  readFills(
    addresses: readonly Address[],
    aggregate: boolean,
  ): Promise<readonly VaultHistoryRead<VaultFill>[]> {
    return Promise.all(
      addresses.map(async (user) => {
        const raw = await this.info.userFills(
          aggregate ? { user, aggregateByTime: true } : { user },
        );
        const rows = decodeVaultUserFills(user, raw);
        if (rows === null || !Array.isArray(raw))
          throw new Error(`Malformed userFills for ${user}`);
        const wire: readonly unknown[] = raw;
        return {
          rows,
          coversFrom: wire.length >= HL_USER_FILLS_LIMIT ? lastWireTime(wire) : null,
        };
      }),
    );
  }

  /**
   * 按地址返回**最近**的资金费（与入参同序）。
   *
   * 先查整个 7 天窗口：不满一页（普通 vault / 空闲 component）即全量，一次请求了事。满页说明被 HL 从旧端
   * 截了，改为从现在起反向按 1h、2h、4h… 的不重叠窗口回看（窗口内满页再正向翻页），凑齐一页即停——
   * HLP component 只需 3 次请求就拿到最近约 3 小时的全部结算，而不是一周前的。走反向回看的地址带覆盖下沿
   * = 最后一个窗口的起点（之后的结算全部读到）。
   */
  readFundingHistory(
    addresses: readonly Address[],
    now: number = Date.now(),
  ): Promise<readonly VaultHistoryRead<VaultFunding>[]> {
    return Promise.all(addresses.map((address) => this.readRecentFunding(address, now)));
  }

  /**
   * vault 自身账本里**最近**的出入金（wire 升序，未去重：反向回看翻页的重叠行由投影按记录身份去重）。
   *
   * 回看到 vault 创建（startTime = 0）：账本不满一页（普通 vault 一辈子几十条）即全部，一次请求了事，
   * 含创建那条 `vaultCreate`。满页则反向回看凑齐一页最近的（HLP 约 5 次请求拿到最近约一个月）。
   */
  readLedgerUpdates(
    address: Address,
    now: number = Date.now(),
  ): Promise<VaultHistoryRead<VaultLedgerUpdate>> {
    return readRecentTimeRange({
      readPage: async (startTime, endTime) => {
        const raw = await this.info.userNonFundingLedgerUpdates({
          user: address,
          startTime,
          endTime,
        });
        const rows = decodeVaultLedgerUpdates(address, raw);
        if (rows === null || !Array.isArray(raw)) {
          throw new Error(`Malformed userNonFundingLedgerUpdates for ${address}`);
        }
        const wire: readonly unknown[] = raw;
        return {
          rows,
          isFull: wire.length >= HL_LEDGER_PAGE_LIMIT,
          lastTime: lastWireTime(wire),
        };
      },
      floor: 0,
      now,
      initialSpanMs: LEDGER_RECENT_SPAN_MS,
      target: HL_LEDGER_PAGE_LIMIT,
    });
  }

  /**
   * 订阅全部地址的某条流（帧语义见 {@link VaultActivityStreamFrames}）；返回一次性退订全部。
   * WS `lost` 时的处置见文件头。
   *
   * ⚠️ transport 不重放末帧：若同 key 已被别处打开，新订阅者要等下一帧。HL 在订阅建立时推一帧快照，
   * 而 vault 地址只由本页观察，实际总是首个订阅者。
   */
  subscribe<K extends VaultActivityStream>(
    stream: K,
    addresses: readonly Address[],
    onFrame: (address: Address, frame: VaultActivityStreamFrames[K]) => void,
  ): Unsubscribe {
    const unsubscribes = addresses.map((address) =>
      this.subscribeAddress(stream, address, onFrame),
    );
    return () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
    };
  }

  /** 某地址某条流的新鲜度：WS 时即 transport key 的新鲜度，挂单降级轮询期间看轮询。 */
  freshnessOf(stream: VaultActivityStream, address: Address): FreshnessSource {
    const key = streamKey(stream, address);
    return this.polls.freshnessOf(key, this.transport.freshnessOf(key));
  }

  private subscribeAddress<K extends VaultActivityStream>(
    stream: K,
    address: Address,
    onFrame: (address: Address, frame: VaultActivityStreamFrames[K]) => void,
  ): Unsubscribe {
    const decode: (address: Address, raw: unknown) => VaultActivityStreamFrames[K] | null =
      STREAM_DECODERS[stream];
    const key = streamKey(stream, address);
    let stopPolling: Unsubscribe | undefined;
    let closed = false;
    const off = this.transport.shared(
      key,
      (emit, options) => this.open(stream, address, emit, options),
      (raw) => {
        const frame = decode(address, raw);
        if (frame === null) return;
        // 挂起被放行后的首个 WS 帧：停轮询、新鲜度交回 WS。
        stopPolling?.();
        stopPolling = undefined;
        onFrame(address, frame);
      },
      () => {
        if (closed || stopPolling !== undefined || stream !== "openOrders") return;
        if (this.transport.freshnessOf(key).getSnapshot() !== "lost") return;
        // stream 为 openOrders 时帧类型即 VaultOpenOrdersFrame（K 是泛型，TS 收窄不到 onFrame）。
        stopPolling = this.pollOpenOrders(
          address,
          onFrame as (address: Address, frame: VaultOpenOrdersFrame) => void,
        );
      },
      { background: true },
    );
    return () => {
      closed = true;
      off();
      stopPolling?.();
    };
  }

  private pollOpenOrders(
    address: Address,
    onFrame: (address: Address, frame: VaultOpenOrdersFrame) => void,
  ): Unsubscribe {
    return this.polls.start(streamKey("openOrders", address), {
      intervalMs: OPEN_ORDERS_POLL_MS,
      readOnce: async (stopped) => {
        const raw = await this.info.frontendOpenOrders({ user: address });
        if (stopped()) return false;
        // info 回裸数组；WS 帧是 `{ orders }`，订单形状相同（同一 frontend 订单形状）。
        const frame = decodeVaultOpenOrdersFrame(address, { orders: raw });
        if (frame === null) return false;
        onFrame(address, frame);
        return true;
      },
    });
  }

  private readRecentFunding(user: Address, now: number): Promise<VaultHistoryRead<VaultFunding>> {
    return readRecentTimeRange({
      readPage: (startTime, endTime) => this.readFundingPage(user, startTime, endTime),
      floor: now - FUNDING_LOOKBACK_MS,
      now,
      initialSpanMs: FUNDING_RECENT_SPAN_MS,
      target: FUNDING_RECENT_TARGET,
    });
  }

  private async readFundingPage(
    user: Address,
    startTime: number,
    endTime: number,
  ): Promise<TimeRangePage<VaultFunding>> {
    const raw = await this.info.userFunding({ user, startTime, endTime });
    const rows = decodeVaultFundingHistory(user, raw);
    if (rows === null || !Array.isArray(raw)) throw new Error(`Malformed userFunding for ${user}`);
    const wire: readonly unknown[] = raw;
    return {
      rows,
      isFull: wire.length >= HL_TIME_RANGE_PAGE_LIMIT,
      lastTime: lastWireTime(wire),
    };
  }

  private open(
    stream: VaultActivityStream,
    user: Address,
    emit: (raw: unknown) => void,
    options: SubscriptionLossOptions,
  ): Promise<RawSubscription> {
    switch (stream) {
      case "openOrders":
        return this.subscriptions.openOrders({ user }, (data) => emit(data), options);
      case "twapStates":
        return this.subscriptions.twapStates({ user }, (data) => emit(data), options);
      case "userFills":
        return this.subscriptions.userFills({ user }, (data) => emit(data), options);
      case "userFillsAggregated":
        return this.subscriptions.userFills(
          { user, aggregateByTime: true },
          (data) => emit(data),
          options,
        );
      case "userFundings":
        return this.subscriptions.userFundings({ user }, (data) => emit(data), options);
    }
  }
}
