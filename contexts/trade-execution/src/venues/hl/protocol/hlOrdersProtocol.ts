import type {
  HlOrderErrorCode,
  HlOrderMarketType,
  HlOrderQuote,
  HlOrderResult,
  HlOrderSide,
  HlOrderTif,
  HlOrderType,
} from "./hlOrderProtocol";

// `hl__place_orders` 的线上契约（SIGLA-2209，ADR-0260 §3）：一批 2–10 笔订单 = 一个意图、一张确认卡、一个 HL `order` action
//（grouping `na`）。零运行时依赖：本文件经 `.` 门进两壳，表格确认卡按 `HlOrdersIntent` + `HlOrdersQuote` 渲染、回执按
// `HlOrdersResult` 逐笔渲染，都不读模型的复述。数值同单笔下单：十进制字符串、人类单位、发给 HL 的 wire 值。

export const HL_PLACE_ORDERS_TOOL = "hl__place_orders";

/** 一批至少 2 笔（1 笔走 `hl__place_order`）。 */
export const HL_PLACE_ORDERS_MIN = 2;
/** 笔数上限缺省 10（KV `computer.placeOrdersMax` 可调，docs/bot/computer.md §10）。 */
export const DEFAULT_HL_PLACE_ORDERS_MAX = 10;
/** 入参 schema 的硬顶：KV 调多大也不超过它。 */
export const HL_PLACE_ORDERS_HARD_MAX = 20;

/** 批里的一笔：字段同单笔下单意图，没有 TP/SL（grouping 固定 `na`）与平仓比例。 */
export interface HlOrdersLeg {
  /** HL wire 标识（perp ticker / spot `@N`）。 */
  readonly coin: string;
  /** 给人看的市场名（perp = ticker，spot = `BASE/USDC`）。 */
  readonly label: string;
  readonly side: HlOrderSide;
  /** base 数量；与 `notionalUsd` 恰有一个非 null。 */
  readonly size: string | null;
  readonly notionalUsd: string | null;
  readonly orderType: HlOrderType;
  /** market 单为 null。 */
  readonly limitPx: string | null;
  /** market 单恒 `Ioc`。 */
  readonly tif: HlOrderTif;
  /** spot 恒 false。 */
  readonly reduceOnly: boolean;
}

/**
 * 写意图 `WriteIntent`（HL `order`，多笔）：`intentHash` 按它算，**笔序敏感**（换了顺序 = 新意图）。同一网络、同一账户、同一
 * `marketType`（HL 拒绝一个 action 混 perp 与 spot，SIGLA-2194）。
 */
export interface HlOrdersIntent {
  readonly venue: "hl";
  readonly network: "mainnet" | "testnet";
  /** 被代理账户（master，小写）。 */
  readonly account: string;
  readonly action: "order";
  readonly marketType: HlOrderMarketType;
  readonly orders: readonly HlOrdersLeg[];
}

/** 报价快照（`Approval.preview`）：逐笔报价（与 `orders` 同序）+ 合计 notional。 */
export interface HlOrdersQuote {
  readonly asOf: string;
  readonly orders: readonly HlOrderQuote[];
  /** 逐笔 notional 之和，USD 2 位。 */
  readonly totalNotionalUsd: string;
}

export type HlOrdersPreview = HlOrdersQuote;

/** 整批的失败码：同单笔下单。 */
export type HlOrdersErrorCode =
  | HlOrderErrorCode
  | "invalid_input"
  | "connector_rate_limited"
  | "connector_unavailable"
  | "internal";

/**
 * 执行结果（`Approval.result`）。`orders` = 逐笔结论（与意图同序，各笔就是单笔下单的 `HlOrderResult`）；null = 一笔都没发出
 *（批准时重报 / 重跑闸不过、授权不在、没发出去）。
 * - `ok: true`：至少一笔挂上或成交（其余可能被拒 / 未知——各笔独立成交，可能部分成功）；
 * - `ok: false`：一笔都没成（`error` = 各笔共同的原因，不一致时 `order_rejected`）。
 */
export type HlOrdersResult =
  | {
      readonly ok: true;
      readonly orders: readonly HlOrderResult[];
      readonly quote: HlOrdersQuote;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: HlOrdersErrorCode;
      readonly orders: readonly HlOrderResult[] | null;
      readonly quote: HlOrdersQuote | null;
      readonly message: string;
    };
