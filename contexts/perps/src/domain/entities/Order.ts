/**
 * Order entity —— 单个 perpetual 挂单（resting open order）的 domain 视角。
 *
 * 来源：`InfoRepository.OpenOrder` DTO（HL `openOrders[*]`）。
 * 目的：收编 OpenOrdersView 里裸算的 filledSize（origSz − sz）与重复的 side 方向判断，
 * 让 UI 吃读模型而非裸 DTO。
 *
 * 设计要点（对齐 Position 读模型）：
 * - 金融值构造时归一化成 BigNumber，NaN/空串守卫到 0
 * - `size` 是 HL `sz`（剩余量），`originalSize` 是 HL `origSz`
 * - 持仓 TP/SL 的 size/originalSize 双零是「触发时平掉整个仓位」的协议哨兵
 */
import type BigNumber from "bignumber.js";

import { safeBN, type Cloid, type Numeric } from "@sigla/shared-kernel/server";
import { decodeChaseCloid } from "@sigla/trading-kernel/server";

import {
  parseTrailingStopTriggerCondition,
  type TrailingStopTriggerCondition,
} from "../calculators/trailingStop";
import type { OpenOrder, OpenOrderTimeInForce } from "./AccountDto";

/** 挂单方向语义（含 reduceOnly 的 Close 变体），镜像 HL 前端 Direction 列。 */
export type OrderDirection = "Long" | "Short" | "Close Long" | "Close Short";

/** 挂单的用户可见执行价格语义；Market 变体不暴露协议滑点保护价。 */
export type OrderExecutionPrice =
  { readonly kind: "market" } | { readonly kind: "limit"; readonly value: BigNumber };

export type AttachedTpslKind = "takeProfit" | "stopLoss";
export type AttachedTpslExecution = "market" | "limit";
/** 随单 TP/SL 腿组合：两类都有才存在「一腿成交撤另一腿」的 OCO 关系。 */
export type AttachedTpslComposition = "tpAndSl" | "tpOnly" | "slOnly";

export interface AttachedTpslLegFields {
  readonly kind: AttachedTpslKind;
  readonly execution: AttachedTpslExecution;
  readonly triggerCondition: string;
  readonly triggerPrice: Numeric;
  readonly limitPrice: Numeric;
  readonly size: Numeric;
}

/** 父单随附 TP/SL 腿的只读领域投影。 */
export class AttachedTpslLeg {
  readonly kind: AttachedTpslKind;
  readonly execution: AttachedTpslExecution;
  readonly triggerCondition: string;
  readonly triggerPrice: BigNumber;
  readonly limitPrice: BigNumber;
  readonly size: BigNumber;

  constructor(fields: AttachedTpslLegFields) {
    this.kind = fields.kind;
    this.execution = fields.execution;
    this.triggerCondition = fields.triggerCondition;
    this.triggerPrice = safeBN(fields.triggerPrice);
    this.limitPrice = safeBN(fields.limitPrice);
    this.size = safeBN(fields.size);
  }
}

/**
 * 持仓 TP/SL 的类型判据。`"Trailing Stop Market"` 虽含 "Stop" 但**不是** TP/SL 腿——
 * 它是 HL 原生 `trailingStop` action 的读回（SIGLA-540 实测），落普通 Open Orders 表，
 * 不进持仓 TP/SL 摘要，也不参与整仓 / 固定数量那组语义。
 */
function isTpslOrderType(orderType: string): boolean {
  if (isTrailingStopOrderType(orderType)) return false;
  return orderType.includes("Take Profit") || orderType.includes("Stop");
}

/**
 * HL `frontendOpenOrders.orderType` 的 trailing 字面量 —— 逐字 `"Trailing Stop Market"`
 * （**不是** `"Trailing Stop"`，后者是官方表格 Type 列的展示串，两者别混用）。
 * 只有 Market 一种，没有 Trailing Stop Limit。见 `.scratch/hl-trailing-stop/FINDINGS.md`。
 */
export const TRAILING_STOP_ORDER_TYPE = "Trailing Stop Market";

export function isTrailingStopOrderType(orderType: string): boolean {
  return orderType === TRAILING_STOP_ORDER_TYPE;
}

export interface OrderFields {
  readonly oid: number;
  readonly cloid?: Cloid;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly limitPrice: Numeric;
  readonly size: Numeric;
  readonly originalSize: Numeric;
  readonly timestamp: number;
  readonly reduceOnly: boolean;
  /** HL 订单类型（frontendOpenOrders.orderType，如 "Limit" / "Stop Market"）。 */
  readonly orderType: string;
  /** HL 触发条件串（frontendOpenOrders.triggerCondition；非触发单 HL 回 "N/A"）。 */
  readonly triggerCondition: string;
  /** HL 触发价（frontendOpenOrders.triggerPx；非触发单 HL 回 "0"）。 */
  readonly triggerPrice: Numeric;
  /** HL 原始 TIF；触发单通常为 null。 */
  readonly tif: OpenOrderTimeInForce;
  /** HL position TP/SL 原始标记；fixed-size TP/SL 可能返回 false。 */
  readonly isPositionTpsl: boolean;
  readonly attachedTpslLegs?: ReadonlyArray<AttachedTpslLegFields>;
}

export class Order {
  readonly oid: number;
  readonly cloid?: Cloid;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly limitPrice: BigNumber;
  readonly size: BigNumber;
  readonly originalSize: BigNumber;
  readonly timestamp: number;
  readonly reduceOnly: boolean;
  readonly orderType: string;
  readonly triggerCondition: string;
  readonly triggerPrice: BigNumber;
  readonly tif: OpenOrderTimeInForce;
  readonly isPositionTpsl: boolean;
  readonly attachedTpslLegs: ReadonlyArray<AttachedTpslLeg>;

  constructor(fields: OrderFields) {
    this.oid = fields.oid;
    if (fields.cloid !== undefined) this.cloid = fields.cloid;
    this.coin = fields.coin;
    this.side = fields.side;
    this.limitPrice = safeBN(fields.limitPrice);
    this.size = safeBN(fields.size);
    this.originalSize = safeBN(fields.originalSize);
    this.timestamp = fields.timestamp;
    this.reduceOnly = fields.reduceOnly;
    this.orderType = fields.orderType;
    this.triggerCondition = fields.triggerCondition;
    this.triggerPrice = safeBN(fields.triggerPrice);
    this.tif = fields.tif;
    this.isPositionTpsl = fields.isPositionTpsl;
    // 就地 sort（不是 toSorted）：`.map()` 已产出新数组，无别名可污染；且 Hermes（RN 引擎）
    // 至今不实现 ES2023 change-array-by-copy，toSorted 在原生壳里是运行时 TypeError。
    this.attachedTpslLegs = (fields.attachedTpslLegs ?? [])
      .map((leg) => new AttachedTpslLeg(leg))
      .sort((left, right) => (left.kind === right.kind ? 0 : left.kind === "takeProfit" ? -1 : 1));
  }

  get isBuy(): boolean {
    return this.side === "buy";
  }

  get hasAttachedTpsl(): boolean {
    return this.attachedTpslLegs.length > 0;
  }

  /** 随单 TP 腿（可能多条——分批止盈）。 */
  get takeProfitLegs(): ReadonlyArray<AttachedTpslLeg> {
    return this.attachedTpslLegs.filter((leg) => leg.kind === "takeProfit");
  }

  /** 随单 SL 腿（可能多条——分批止损）。 */
  get stopLossLegs(): ReadonlyArray<AttachedTpslLeg> {
    return this.attachedTpslLegs.filter((leg) => leg.kind === "stopLoss");
  }

  /** 随单腿组合；无腿回 null。同 kind 多腿（分批）按 kind 归并，不按腿数。 */
  get attachedTpslComposition(): AttachedTpslComposition | null {
    const hasTp = this.takeProfitLegs.length > 0;
    const hasSl = this.stopLossLegs.length > 0;
    if (hasTp && hasSl) return "tpAndSl";
    if (hasTp) return "tpOnly";
    if (hasSl) return "slOnly";
    return null;
  }

  /** 触发单（TP/SL）判据，对齐 HL：非触发单 triggerCondition 回 "N/A"。 */
  get isTrigger(): boolean {
    return this.triggerCondition !== "N/A";
  }

  /**
   * 是否 trailing stop 挂单——协议字面量恒为 `"Trailing Stop Market"`，但官方 Type 列
   * 展示的是「Trailing Stop」（FINDINGS §4 实测，两者别混用），UI 拿这个判据去挑展示串。
   */
  get isTrailingStop(): boolean {
    return isTrailingStopOrderType(this.orderType);
  }

  /**
   * trailing stop 挂单的结构化触发条件（激活价/回撤%），供 UI 拼「激活: X / 回撤: Y%」
   * / 「触发: {triggerPrice} / 回撤: Y%」这类对齐官方的本地化展示；非 trailing stop
   * 或解析不上时回 null，调用方兜底 `triggerCondition` 原串直出。
   */
  get trailingStopTriggerCondition(): TrailingStopTriggerCondition | null {
    if (!this.isTrailingStop) return null;
    return parseTrailingStopTriggerCondition(this.triggerCondition);
  }

  /** 是否为持仓 TP/SL；HL 的 fixed-size 单可能不带 isPositionTpsl 标记。 */
  get isPositionTpslOrder(): boolean {
    return this.reduceOnly && this.isTrigger && isTpslOrderType(this.orderType);
  }

  /** size/originalSize 同为 0 是 HL「触发时平掉整个仓位」的哨兵值。 */
  get closesEntirePosition(): boolean {
    return this.isPositionTpslOrder && this.size.isZero() && this.originalSize.isZero();
  }

  /** 是否有真实 limit price；Market trigger 的 limitPx 仅是滑点保护价。 */
  get hasLimitPrice(): boolean {
    return this.orderType.endsWith("Limit");
  }

  /**
   * 是否 Chase 腿（按 cloid 解码判，非协议字段）：官方 Open Orders 把它识别为 `Chase` 类型、
   * 不提供 Modify（撤腿即终止会话），本仓 Chase 会话腿的 wire `orderType` 原样是 `Limit`，
   * 靠 cloid 里编码的元数据区分（SIGLA-1316）。`timestamp` 当 referenceTimestamp 恒成立——
   * 挂单必然晚于会话起始时刻。
   */
  get isChaseLeg(): boolean {
    return this.cloid !== undefined && decodeChaseCloid(this.cloid, this.timestamp) !== null;
  }

  /** 用户可见执行价格；trigger-market 的 limitPx 仅供协议滑点保护。 */
  get executionPrice(): OrderExecutionPrice {
    return this.isTrigger && !this.hasLimitPrice
      ? { kind: "market" }
      : { kind: "limit", value: this.limitPrice };
  }

  /**
   * 价位语义价（图表线 / 价格列定位用）：触发单用 triggerPx（真实触发价），
   * 普通单用 limitPx。触发单的 limitPx 是 HL 给市价触发单设的滑点保护价，
   * 不是触发价——拿它定位会把线画到滑点价去。
   */
  get displayPrice(): BigNumber {
    return this.isTrigger ? this.triggerPrice : this.limitPrice;
  }

  /** 已成交量 = 原始量 − 剩余量（BigNumber 精度）。 */
  get filledSize(): BigNumber {
    return this.originalSize.minus(this.size);
  }

  /**
   * 方向语义（HL 前端 Direction 列）：buy=Long / sell=Short；reduceOnly 时为平仓
   * （买入平空 Close Short、卖出平多 Close Long）。颜色仍按 isBuy（buy 绿 / sell 红）。
   */
  get directionLabel(): OrderDirection {
    if (this.reduceOnly) return this.isBuy ? "Close Short" : "Close Long";
    return this.isBuy ? "Long" : "Short";
  }

  /**
   * 挂单价值 = 真实限价 × 原始量（对齐 HL：用 origSz，不随成交递减）；
   * Market execution 与整仓 TP/SL 均不可计算。
   */
  get orderValue(): BigNumber | undefined {
    if (this.closesEntirePosition || this.executionPrice.kind === "market") return undefined;
    return this.limitPrice.multipliedBy(this.originalSize);
  }

  /**
   * Order Value 列排序用名义额：恒为 `limitPx × origSz`，与展示语义（`orderValue` 的
   * `undefined` → 壳印 `Market` / `--`）脱钩，官方比较器同口径（HL bundle `X2` 行构建）。
   * 触发市价单的 `limitPx` 是协议滑点保护价，官方排序直接拿它参与比较；整仓 TP/SL
   * `origSz = 0` 自然得 0（升序最前、降序最后），不是「恒排末尾」。见 SIGLA-1240。
   */
  get orderValueSortKey(): BigNumber {
    return this.limitPrice.multipliedBy(this.originalSize);
  }

  /** 成交进度文案 `N%`（已成交量 / 原始量，整数百分比，仅展示用）；原始量为 0 → `0%`。 */
  get fillProgressText(): string {
    if (this.originalSize.isZero()) return "0%";
    // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- 整数百分比（0-100），无小数点可本地化（ADR-0168 后果节）
    return `${this.filledSize.dividedBy(this.originalSize).times(100).toFixed(0)}%`;
  }
}

/** `OpenOrder` DTO → `OrderFields`（Order 与 HistoricalOrder 共用的快照字段映射）。 */
export function orderFieldsFromOpenOrder(raw: OpenOrder): OrderFields {
  return {
    oid: raw.oid,
    ...(raw.cloid !== undefined ? { cloid: raw.cloid } : {}),
    coin: raw.coin,
    side: raw.side,
    limitPrice: raw.limitPx,
    size: raw.sz,
    originalSize: raw.origSz,
    timestamp: raw.timestamp,
    reduceOnly: raw.reduceOnly,
    orderType: raw.orderType,
    triggerCondition: raw.triggerCondition,
    triggerPrice: raw.triggerPx,
    tif: raw.tif,
    isPositionTpsl: raw.isPositionTpsl,
    attachedTpslLegs: (raw.attachedTpslLegs ?? []).map((leg) => ({
      kind: leg.orderType.includes("Take Profit") ? "takeProfit" : "stopLoss",
      execution: leg.orderType.endsWith("Limit") ? "limit" : "market",
      triggerCondition: leg.triggerCondition,
      triggerPrice: leg.triggerPx,
      limitPrice: leg.limitPx,
      size: leg.sz,
    })),
  };
}

/** 从 `InfoRepository.OpenOrder` DTO 构造 Order entity。 */
export function orderFromOpenOrder(raw: OpenOrder): Order {
  return new Order(orderFieldsFromOpenOrder(raw));
}
