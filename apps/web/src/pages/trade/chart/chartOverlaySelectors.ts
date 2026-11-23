/**
 * 图表叠加层的纯映射选择器：把账户读投影投影成 widget 的中立展示 shape。
 * 金融派生（PnL / 强平价格式化）在此用 PerpMarket 格式化方法收口，
 * widget 只接格式化字符串（ADR-0017 / 金融硬规则）。
 *
 * platform-bound（绑 @sigla/widgets/tradingview 覆盖物 shape）→ 随 K 线图回壳 apps/web（ADR-0049 issue 07）。
 * 底层读模型（Order / PerpMarket / Position / PositionMarginView）经 @sigla/perps（`.` 门）拿。
 * 成交 B/S 标记被 perps / spot 两个绑定件共用，上提到 `../chartTradeMarkers`。
 */
import type BigNumber from "bignumber.js";

import type { Order, PerpMarket, Position, PositionMarginView } from "@sigla/perps";
import { isTrailingStopOrderType } from "@sigla/perps/shell";
import { formatOfficialQuote } from "@sigla/shared-kernel";
import type { ChartOrderLine, ChartPositionLine } from "@sigla/widgets/tradingview";

import { projectChartOrderLines } from "../chartOrderLines";

export interface ChartPositionLineInput {
  readonly position: Position;
  readonly view: PositionMarginView;
  readonly market: PerpMarket;
  readonly referencePrice: string;
}

function formatChartQuantity(market: PerpMarket, size: BigNumber): string {
  return market.formatSizeForDisplay(size);
}

/** Position + 实时 view → 持仓线中立 shape；flat 仓返回 null（无线）。 */
export function toChartPositionLine({
  position,
  view,
  market,
  referencePrice,
}: ChartPositionLineInput): ChartPositionLine | null {
  if (position.isFlat) return null;
  // PnL 版式对齐 HL「PNL $X / PNL -$X」；符号同时驱动 pill 填充色（盈绿亏红）。
  const isLoss = view.unrealizedPnL.isNegative();
  const pnl = formatOfficialQuote(view.unrealizedPnL.abs());
  return {
    price: market.formatOfficialPriceForDisplay(position.entryPrice, referencePrice),
    qty: formatChartQuantity(market, position.absSize),
    pnlText: `PNL ${isLoss ? "-" : ""}$${pnl}`,
    tone: position.isLong ? "long" : "short",
    pnlTone: isLoss ? "loss" : "profit",
    ...(view.liquidationPrice !== null
      ? {
          liquidationPrice: market.formatOfficialPriceForDisplay(
            view.liquidationPrice,
            referencePrice,
          ),
        }
      : {}),
  };
}

/**
 * 挂单 → HL 版式标签：
 * - 触发单（triggerCondition≠"N/A"）：`TP|SL {条件}`，TP=orderType 含 "Take Profit"，
 *   其余触发单归 SL；HL 条件串里的 above/below 渲染成 >/<（对齐 HL 图表）。
 * - 普通单：`{orderType} {限价（带千分位）} {triggerCondition}`，如 `Limit 1,630.0 N/A`
 *   （尾巴 N/A 即非触发单的 triggerCondition 原值，照搬 HL）。
 */
function toOrderLabel(
  o: Order,
  market: PerpMarket,
  referencePrice: string | null | undefined,
): string {
  if (o.triggerCondition !== "N/A") {
    // Trailing Stop 既不是 TP 也不是 SL（HL `trailingStop` 是独立 action）——沿用它自己的名字，
    // 否则 `SL Activation above 2600, …` 会把一条追踪止损谎报成止损单。
    const prefix = isTrailingStopOrderType(o.orderType)
      ? "Trailing"
      : o.orderType.includes("Take Profit")
        ? "TP"
        : "SL";
    return `${prefix} ${o.triggerCondition.replace(/above/i, ">").replace(/below/i, "<")}`;
  }
  return `${o.orderType} ${market.formatOfficialPriceFormattedForDisplay(o.limitPrice, referencePrice)} ${o.triggerCondition}`;
}

/** pending 线只保留订单类型与目标价，避免状态文案挤占图表空间。 */
export function toChartOrderLinePendingLabel(
  order: Order,
  market: PerpMarket,
  targetPrice: string,
  referencePrice?: string,
): string {
  const prefix = order.isTrigger
    ? order.orderType.includes("Take Profit")
      ? "TP"
      : "SL"
    : order.orderType;
  return `${prefix} ${market.formatOfficialPriceFormattedForDisplay(targetPrice, referencePrice)}`;
}

export interface ChartOrderLinesInput {
  readonly orders: ReadonlyArray<Order>;
  readonly coin: string;
  readonly market: PerpMarket;
  readonly referencePrice?: string;
  /** 当前 coin 的持仓 |size|（BigNumber）；用于回填整仓 TP/SL（HL sz="0"）的数量。无仓时缺省。 */
  readonly positionSize?: BigNumber;
  readonly interactivity?: {
    readonly canAttempt: boolean;
    readonly pendingModifyOid?: number;
    readonly pendingCancelOid?: number;
  };
}

function canInteractWithOrderLine(
  o: Order,
  interactivity: ChartOrderLinesInput["interactivity"],
): boolean {
  if (!interactivity?.canAttempt) return false;
  return interactivity.pendingModifyOid !== o.oid && interactivity.pendingCancelOid !== o.oid;
}

/** 当前市场挂单 → 挂单线（含 TP/SL）。非当前 coin 的单丢弃。 */
export function toChartOrderLines({
  orders,
  coin,
  market,
  referencePrice,
  positionSize,
  interactivity,
}: ChartOrderLinesInput): ChartOrderLine[] {
  // 整仓 TP/SL 触发单 HL 回 sz="0"（数量由仓位隐含）。formatSize 对 0 会抛 RangeError
  // （下单校验器语义），故 0-size 时用持仓 size 回填（对齐 HL 图上显示的仓位数量）；
  // 无仓位（理论上不该有 0-size 单）则留空，不挂徽章（线照画）。
  return projectChartOrderLines(
    orders
      .filter((o) => o.coin === coin)
      // 未激活的 Trailing Stop（带 activationPx）HL 回 `triggerPx: "0.0"`——它在图上没有位置，
      // 照画就是钉在纵轴 0 的一条线（SIGLA-373 testnet 实测）。只收敛 trailing 这一类：
      // 其它触发单的 0 价位是夹具态，不在本票范围内改判。
      .filter((o) => !isTrailingStopOrderType(o.orderType) || o.displayPrice.gt(0))
      .map((o) => {
        const canInteract = canInteractWithOrderLine(o, interactivity);
        return {
          oid: o.oid,
          isBuy: o.isBuy,
          // 触发单（TP/SL）用 triggerPx 定位，普通单用 limitPx（见 Order.displayPrice）。
          price: o.displayPrice,
          size: o.size.isZero() && positionSize ? positionSize : o.size,
          label: toOrderLabel(o, market, referencePrice),
          // Chase 腿只保留 Cancel：拖线改单与表格铅笔同口径，撤腿即终止会话（SIGLA-1316）。
          editable: canInteract && !o.isChaseLeg,
          cancellable: canInteract,
        };
      }),
    market,
  );
}
