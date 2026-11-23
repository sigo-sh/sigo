/**
 * Vault Account State 的流水侧（挂单 / 订单历史 / TWAP / 成交 / 资金费）读记录。
 *
 * 一条记录 = 被观察地址集合里**某一个地址**的一条 HL 流水（`address` 标出来源），字段名沿用 HL wire
 * （`limitPx` / `sz` / `origSz` …，side 归一为 buy/sell）。Parent Vault 的流水 tab = 自身 + 全部
 * Component Vault 的记录合并后按时间倒序，**不轧差**（FINDINGS「流水类 tab」）。
 *
 * 只收 perp 记录（与 perps 账户读同口径，`classifyMarket(coin) === "perp"`）：vault 账户的 spot / outcome
 * 流水不出行。口径判官：docs/spikes/hl-parent-vault-account-state/FINDINGS.md。
 */
import type { Address } from "@sigla/shared-kernel";

export type VaultOrderSide = "buy" | "sell";

/** HL 挂单 TIF（`openOrders[*].tif`）；触发单通常为 null。 */
export type VaultOrderTimeInForce =
  "Gtc" | "Ioc" | "Alo" | "FrontendMarket" | "LiquidationMarket" | null;

/** 父挂单随附、尚未展开为顶层挂单的 TP/SL 腿（HL `children[*]`）。 */
export interface VaultAttachedTpslOrder {
  readonly orderType: string;
  readonly triggerCondition: string;
  readonly triggerPx: string;
  readonly limitPx: string;
  readonly sz: string;
}

/** 一条挂单（HL `openOrders` 订阅 / `historicalOrders[*].order` 同形）。 */
export interface VaultOpenOrder {
  readonly address: Address;
  readonly oid: number;
  readonly coin: string;
  readonly side: VaultOrderSide;
  readonly limitPx: string;
  readonly sz: string;
  readonly origSz: string;
  readonly timestamp: number;
  readonly reduceOnly: boolean;
  readonly orderType: string;
  /** 非触发单 HL 回 "N/A"。 */
  readonly triggerCondition: string;
  /** 非触发单 HL 回 "0.0"。 */
  readonly triggerPx: string;
  readonly tif: VaultOrderTimeInForce;
  readonly isPositionTpsl: boolean;
  readonly attachedTpslLegs: readonly VaultAttachedTpslOrder[];
}

/** 一个地址的一帧挂单快照。 */
export interface VaultOpenOrdersFrame {
  readonly orders: readonly VaultOpenOrder[];
  /**
   * 该帧是否被 HL 截断：`openOrders` 订阅每个地址至多推 100 条（全品类计数，2026-10-05 mainnet
   * 实测 HLP 两个 component 各恰好 100 条，与 info `frontendOpenOrders` 同限）。
   */
  readonly isTruncated: boolean;
}

/** 订单历史一条（HL `historicalOrders`）：一次状态事件 + 该时点的挂单快照。 */
export interface VaultHistoricalOrder {
  readonly address: Address;
  readonly order: VaultOpenOrder;
  readonly status: string;
  readonly statusTimestamp: number;
}

/** TWAP 状态（HL `TwapState`，`twapStates` 订阅与 `twapHistory` 条目共形）。 */
export interface VaultTwapState {
  readonly coin: string;
  readonly side: VaultOrderSide;
  readonly sz: string;
  readonly executedSz: string;
  readonly executedNtl: string;
  readonly minutes: number;
  readonly randomize: boolean;
  readonly reduceOnly: boolean;
  /** 起始时间（ms）。 */
  readonly timestamp: number;
  readonly triggerPx?: string;
  readonly stopPx?: string;
}

/** 运行中的 TWAP（`twapStates` 订阅项）。 */
export interface VaultActiveTwap {
  readonly address: Address;
  readonly twapId: number;
  readonly state: VaultTwapState;
}

export type VaultTwapStatus =
  "finished" | "activated" | "terminated" | "error" | "waitingForTrigger" | "stopped" | "unknown";

/** TWAP 历史一条（HL `twapHistory`）。 */
export interface VaultTwapHistoryEntry {
  readonly address: Address;
  /** 创建时间（ms；wire 是秒）。 */
  readonly time: number;
  readonly state: VaultTwapState;
  readonly status: VaultTwapStatus;
  readonly errorDescription?: string;
  readonly twapId?: number;
}

/** 一笔成交（HL `userFills` / `userTwapSliceFills[*].fill` 同形）。 */
export interface VaultFill {
  readonly address: Address;
  readonly oid: number;
  /** 全局唯一成交 ID（FINDINGS：8 地址 × 2000 条零重复；`hash` 不唯一）。 */
  readonly tid: number;
  readonly coin: string;
  readonly side: VaultOrderSide;
  readonly px: string;
  readonly sz: string;
  readonly timestamp: number;
  readonly crossed: boolean;
  readonly dir?: string;
  readonly fee: string;
  readonly builderFee?: string;
  readonly closedPnl: string;
  readonly hash: string;
}

/**
 * 一条资金费结算（HL `userFunding` 的 `delta` / WS `userFundings` 条目同形）：某地址某币某整点一条。
 * Parent Vault 合并时**每条腿一行、不按币轧差**（FINDINGS：官方 USELESS 行就是单个 component 那条腿）。
 */
export interface VaultFunding {
  readonly address: Address;
  /** 结算时间（ms）。 */
  readonly time: number;
  readonly coin: string;
  /** 带符号收付（负 = 付、正 = 收）。 */
  readonly usdc: string;
  /** 结算时点带符号持仓量。 */
  readonly szi: string;
  readonly fundingRate: string;
}

/**
 * 一个地址的一份流水读（成交 / 资金费）。HL 每次只给有限条数（`userFills` 最近 2000 条、`userFunding` 每页
 * 500 条），忙碌的 component 一小时就到顶、空闲的覆盖数天——各地址的覆盖起点不同。
 */
export interface VaultHistoryRead<T> {
  readonly rows: readonly T[];
  /**
   * 该地址的记录从这一刻起是完整的（被 HL 条数上限截断时的最早记录时间）；`null` = 读到的就是全部
   * （或整个回看窗口）。合并时按全部地址里最晚的下沿截齐，免得合并表尾部悄悄缺掉某个 component。
   */
  readonly coversFrom: number | null;
}

/** 合并后的挂单视图。 */
export interface VaultOpenOrdersState {
  /** 按下单时间倒序，至多 {@link VAULT_OPEN_ORDERS_DISPLAY_LIMIT} 条。 */
  readonly orders: readonly VaultOpenOrder[];
  /** 合并结果不是全量：任一地址被 HL 截断，或合并后超出展示上限。计数印 `(100+)`。 */
  readonly isTruncated: boolean;
}

/**
 * 挂单展示上限：官方 vault 页 Open Orders 只渲前 100 条、计数 `(100+)`、不翻页（FINDINGS）。
 * HL 订阅本身每地址也只给 100 条，合并后再截一次，展示的是「各地址最近 100 条」并集里最新的 100 条。
 */
export const VAULT_OPEN_ORDERS_DISPLAY_LIMIT = 100;
