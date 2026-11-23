import BigNumber from "bignumber.js";

import type { Direction } from "../signal/dsl";
import type { ExitTrigger } from "./exitOrders";
import type { FillFees, FillSide } from "./fills";

// 账本产出的记录（SIGLA-1877 从 account.ts 拆出）：成交、平掉的一笔交易、没成交的单子、持仓，回测报告与模拟部署共用。

/** 成交方式：市价（下一根开盘）、限价、止损、止盈、追踪止损、强平。 */
/** 成交方式；`manual` = 所有者在交易所手动下的单（实盘仓位偏差后按实际继续时补记，SIGLA-2048），回测与模拟不会有。 */
export type FillTrigger = "market" | "limit" | "breakout" | ExitTrigger | "liquidation" | "manual";

export interface Fill {
  readonly time: number;
  readonly orderId: string;
  readonly action: "open" | "close";
  readonly side: FillSide;
  readonly price: string;
  readonly size: string;
  readonly notional: string;
  readonly hlFee: string;
  readonly builderFee: string;
  readonly trigger: FillTrigger;
  readonly reason: string | null;
  /** 加仓（并进已有仓位）或部分减仓的那笔（SIG-205）；开平整仓不写。部署推送按它推加仓 / 减仓、不推成开仓 / 平仓。 */
  readonly positionChange?: "add" | "reduce";
}

export interface ClosedTrade {
  readonly entryId: string;
  readonly direction: Direction;
  readonly size: string;
  readonly entryTime: number;
  readonly entryPrice: string;
  readonly exitTime: number;
  readonly exitPrice: string;
  /** 价差盈亏（未扣费）。 */
  readonly grossPnl: string;
  /** 开平两笔的 HL 手续费合计。 */
  readonly hlFee: string;
  /** 开平两笔的 builder fee 合计。 */
  readonly builderFee: string;
  /** 持仓期间的资金费净收付（正 = 收到）。 */
  readonly funding: string;
  /**
   * 强平时没退回的保证金：强平那一刻本仓剩余保证金（≤ 维持保证金），不含账户其余现金。非强平为 0；跳空越过破产价时
   * 为负，表示超出本仓保证金的亏损不由用户承担。
   */
  readonly forfeitedMargin: string;
  /** 净盈亏 = 价差盈亏 − 手续费 + 资金费 − 没退回的保证金。 */
  readonly netPnl: string;
  /** 最大不利波动（MAE）：持仓期间最不利的价位对应的价差盈亏（≤ 0，未扣费）。口径见 `observe`。 */
  readonly mae: string;
  /** 最大有利波动（MFE）：持仓期间最有利的价位对应的价差盈亏（≥ 0，未扣费）。 */
  readonly mfe: string;
  /** MAE 占开仓名义价值的百分比。 */
  readonly maePct: string;
  /** MFE 占开仓名义价值的百分比。 */
  readonly mfePct: string;
  readonly entryReason: string | null;
  /** 平仓那笔单子：`strategy.close` / `strategy.exit` 的 id，或反手时新开仓的 entry id。 */
  readonly exitOrderId: string;
  readonly exitTrigger: FillTrigger;
  readonly exitReason: string | null;
  /** 只平了仓位的一部分（减仓，SIG-205）；整仓平掉不写。 */
  readonly partial?: true;
}

export interface SkippedOrder {
  readonly time: number;
  readonly orderId: string;
  readonly reason: "size_below_lot" | "no_equity" | "insufficient_margin" | "invalid_risk_stop";
}

export interface OpenPosition {
  readonly entryId: string;
  readonly direction: Direction;
  readonly size: BigNumber;
  readonly entryTime: number;
  readonly entryPrice: BigNumber;
  readonly entryHlFee: BigNumber;
  readonly entryBuilderFee: BigNumber;
  readonly entryReason: string | null;
  /** 持仓以来的资金费净收付（正 = 收到）。 */
  readonly funding: BigNumber;
  /** 持仓期间确定出现过的最低 / 最高价（MAE / MFE 用，见 `observe`）。 */
  readonly lowest: BigNumber;
  readonly highest: BigNumber;
  /**
   * 减仓（SIG-205）的平仓手续费里，按剩余比例留在本仓逐仓保证金里扣掉的那份：HL 减逐仓仓位时先从本仓保证金扣平仓费、再按剩余
   * 比例释放保证金（testnet 实测，docs/spikes/strategy-add-reduce/FINDINGS.md）。只影响逐仓保证金与强平价，不进交易记录的手续费
   * （平仓费整笔记在那次减仓的交易上）。缺省 = 0（没减过仓）。
   */
  readonly partialCloseFees?: BigNumber;
  /**
   * 加仓（SIG-205）之前各段已经确定的最大不利 / 有利波动（价差盈亏，按当时的数量与均价算；减仓按剩余比例缩小）。加仓开新的一段，
   * `lowest` / `highest` 从加仓那一刻重新记，免得用加仓后的数量与均价去算加仓前的极值。缺省 = 没加过仓。
   */
  readonly priorMae?: BigNumber;
  readonly priorMfe?: BigNumber;
  /** 这笔仓位成交过几次加仓（SIG-205，结构化加仓动作的「最多加 N 次」按它判）。缺省 = 0。 */
  readonly adds?: number;
}

/** 持仓以来的最大不利 / 有利波动（MAE ≤ 0、MFE ≥ 0）：当前这段按两端价位算，再并上加仓之前各段记下的。 */
export function positionExcursions(position: OpenPosition): {
  readonly mae: BigNumber;
  readonly mfe: BigNumber;
} {
  const extremes = [
    positionPnl(position, position.lowest),
    positionPnl(position, position.highest),
  ];
  const mae = BigNumber.min(
    ...extremes,
    ...(position.priorMae === undefined ? [] : [position.priorMae]),
  );
  const mfe = BigNumber.max(
    ...extremes,
    ...(position.priorMfe === undefined ? [] : [position.priorMfe]),
  );
  return { mae, mfe };
}

/**
 * 加仓时开新的一段（SIG-205）：这之前的极值按加仓前的数量与均价并进 `priorMae` / `priorMfe`，之后的两端价位从 `price`（加仓那一刻的
 * 市场价）重新记。
 */
export function excursionSegmentAfterAdd(
  before: OpenPosition,
  price: BigNumber,
): Pick<OpenPosition, "priorMae" | "priorMfe" | "lowest" | "highest"> {
  const { mae, mfe } = positionExcursions(before);
  return { priorMae: mae, priorMfe: mfe, lowest: price, highest: price };
}

/** 减仓时按比例分加仓之前各段的极值（`ratio` = 分到的数量 ÷ 减仓前数量）；没加过仓就没有。 */
export function scaledPriorExcursions(
  position: OpenPosition,
  ratio: (value: BigNumber) => BigNumber,
): Pick<OpenPosition, "priorMae" | "priorMfe"> {
  return {
    ...(position.priorMae === undefined ? {} : { priorMae: ratio(position.priorMae) }),
    ...(position.priorMfe === undefined ? {} : { priorMfe: ratio(position.priorMfe) }),
  };
}

/** 按某价平掉整个仓位的价差盈亏（未扣费）：(价 − 开仓价) × 数量 × 方向。 */
export function positionPnl(position: OpenPosition, price: BigNumber): BigNumber {
  return price
    .minus(position.entryPrice)
    .times(position.size)
    .times(position.direction === "long" ? 1 : -1);
}

/** 未平仓位按某价的样子：期末持仓（回测报告）、部署的当前持仓。 */
export interface OpenPositionSnapshot {
  readonly entryId: string;
  readonly direction: "long" | "short";
  readonly size: string;
  readonly entryTime: number;
  readonly entryPrice: string;
  /** 按最后一根收盘价计的未实现盈亏（未扣平仓费）。 */
  readonly unrealizedPnl: string;
}

/** 按某个标记价（期末 / 最近一根的收盘价）给出仓位视图。 */
export function openPositionAt(position: OpenPosition, mark: BigNumber): OpenPositionSnapshot {
  return {
    entryId: position.entryId,
    direction: position.direction,
    size: position.size.toFixed(),
    entryTime: position.entryTime,
    entryPrice: position.entryPrice.toFixed(),
    unrealizedPnl: positionPnl(position, mark).toFixed(),
  };
}

/** 平仓那笔：成交价、时刻、单号、成交方式、原因。 */
export interface ClosingFill {
  readonly price: BigNumber;
  readonly time: number;
  readonly orderId: string;
  readonly trigger: FillTrigger;
  readonly reason: string | null;
}

/**
 * 平掉一个仓位的交易记录：手续费合计开平两笔，净盈亏 = 价差盈亏 − 手续费 + 资金费 − 没退回的保证金。MAE / MFE 取仓位记下的
 * 两端价位（平仓前各路径已记下开盘价与触发 / 参考价），较差的是 MAE、较好的是 MFE（多空通用）。
 */
export function closedTrade(
  position: OpenPosition,
  exit: ClosingFill,
  fees: FillFees,
  forfeited: BigNumber,
): ClosedTrade {
  const grossPnl = positionPnl(position, exit.price);
  const { mae, mfe } = positionExcursions(position);
  const entryNotional = position.entryPrice.times(position.size);
  const pctOfEntry = (pnl: BigNumber) => pnl.div(entryNotional).times(100).toFixed(4);
  const hlFee = position.entryHlFee.plus(fees.hl);
  const builderFee = position.entryBuilderFee.plus(fees.builder);
  return {
    entryId: position.entryId,
    direction: position.direction,
    size: position.size.toFixed(),
    entryTime: position.entryTime,
    entryPrice: position.entryPrice.toFixed(),
    exitTime: exit.time,
    exitPrice: exit.price.toFixed(),
    grossPnl: grossPnl.toFixed(),
    hlFee: hlFee.toFixed(),
    builderFee: builderFee.toFixed(),
    funding: position.funding.toFixed(),
    forfeitedMargin: forfeited.toFixed(),
    netPnl: grossPnl
      .minus(hlFee)
      .minus(builderFee)
      .plus(position.funding)
      .minus(forfeited)
      .toFixed(),
    mae: mae.toFixed(),
    mfe: mfe.toFixed(),
    maePct: pctOfEntry(mae),
    mfePct: pctOfEntry(mfe),
    entryReason: position.entryReason,
    exitOrderId: exit.orderId,
    exitTrigger: exit.trigger,
    exitReason: exit.reason,
  };
}
