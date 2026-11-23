import BigNumber from "bignumber.js";

import type { Direction, ExitIntent } from "../signal/dsl";
import { toLedger } from "./bridge";
import type { FillSide } from "./fills";
import type { LedgerBar } from "./ledgerBar";

// 离场单的触发规则（spec §3，SIGLA-1873；账本层 BigNumber）：
// - 止损 / 止盈 / 追踪止损按 K 线最高价 / 最低价判断是否**触及**，按触发价成交（滑点由调用方加）。
// - 止损类跳空：开盘就已越过止损价（多头开盘 < 止损价），按开盘价成交——真实成交不会好于开盘，结果偏保守。
//   止盈跳空（开盘就越过止盈价）仍按止盈价，不吃有利跳空。
// - 同一根里止损类与止盈都被触到，按先止损处理；止损与追踪止损都在，取先被触到的那个（多头取较高者）。
// - 追踪止损：多头止损价 = 生效以来的最高价 − 距离（空头 = 最低价 + 距离）。「生效」= 挂到仓位上的那一刻（开仓成交价，
//   或仓位已开时挂单那根的收盘价）；给了启动价则先触到启动价才开始。本根先用开盘前的极值判断触发，没触发再用本根的
//   高 / 低推进极值，下一根生效（不假设本根先高后低）。只给回撤距离即刻开始追踪（Pine 要求 trail_price / trail_points
//   才启动，这里放宽）。

export type ExitTrigger = "stop" | "take_profit" | "trailing_stop";

interface TrailState {
  readonly offset: BigNumber;
  /** 启动价；null = 挂上即追踪。 */
  readonly activation: BigNumber | null;
  /** 生效以来的极值（多头最高、空头最低）；null = 还没启动。 */
  readonly extreme: BigNumber | null;
}

/** 已挂到具体仓位上的离场单（价位已按 HL 规则换算成 BigNumber）。 */
export interface ArmedExit {
  readonly intent: ExitIntent;
  readonly direction: Direction;
  readonly stop: BigNumber | null;
  readonly takeProfit: BigNumber | null;
  readonly trail: TrailState | null;
}

/** 已挂离场单的落盘形态（SIGLA-1877）：价位记成十进制字符串，还原后 BigNumber 逐位相同。 */
export interface ArmedExitSnapshot {
  readonly intent: ExitIntent;
  readonly direction: Direction;
  readonly stop: string | null;
  readonly takeProfit: string | null;
  readonly trail: {
    readonly offset: string;
    readonly activation: string | null;
    readonly extreme: string | null;
  } | null;
}

const decimalText = (value: BigNumber | null) => (value === null ? null : value.toFixed());
const parseDecimal = (value: string | null) => (value === null ? null : new BigNumber(value));

export function snapshotArmedExit(exit: ArmedExit): ArmedExitSnapshot {
  const { trail } = exit;
  return {
    intent: exit.intent,
    direction: exit.direction,
    stop: decimalText(exit.stop),
    takeProfit: decimalText(exit.takeProfit),
    trail:
      trail === null
        ? null
        : {
            offset: trail.offset.toFixed(),
            activation: decimalText(trail.activation),
            extreme: decimalText(trail.extreme),
          },
  };
}

export function restoreArmedExit(snapshot: ArmedExitSnapshot): ArmedExit {
  const { trail } = snapshot;
  return {
    intent: snapshot.intent,
    direction: snapshot.direction,
    stop: parseDecimal(snapshot.stop),
    takeProfit: parseDecimal(snapshot.takeProfit),
    trail:
      trail === null
        ? null
        : {
            offset: new BigNumber(trail.offset),
            activation: parseDecimal(trail.activation),
            extreme: parseDecimal(trail.extreme),
          },
  };
}

export interface ExitHit {
  readonly exit: ArmedExit;
  readonly trigger: ExitTrigger;
  /** 成交参考价（未加滑点）。 */
  readonly reference: BigNumber;
}

/** 开仓方向的成交侧：多头买、空头卖。 */
export function entrySide(direction: Direction): FillSide {
  return direction === "long" ? "buy" : "sell";
}

/** 平仓方向的成交侧：多头卖、空头买。 */
export function exitSide(direction: Direction): FillSide {
  return direction === "long" ? "sell" : "buy";
}

/** 比较两个有限价位（NaN 不会进到这里，按相等处理）。 */
function compare(a: BigNumber, b: BigNumber): number {
  return a.comparedTo(b) ?? 0;
}

export interface ArmExitInput {
  readonly intent: ExitIntent;
  readonly direction: Direction;
  /** 追踪的起点：开仓成交价，或仓位已开时挂单那根的收盘价。 */
  readonly startPrice: BigNumber;
  readonly szDecimals: number;
  /** 同 id 重挂到同一笔仓位时的旧状态：保留追踪极值（价位可以每根更新，追踪进度不丢）。 */
  readonly previous: ArmedExit | undefined;
}

/**
 * 把离场单挂到仓位上：脚本给的价位经换算口按 HL 价格规则取整，方向对用户不利——止损 / 止盈是平仓单（平多卖向下、平空买向上）；
 * 启动价是开仓方向的价位（多头向上取、空头向下取，晚一点启动）；回撤距离不是价位，只转换不取整。
 */
export function armExit({
  intent,
  direction,
  startPrice,
  szDecimals,
  previous,
}: ArmExitInput): ArmedExit {
  const levelOf = (value: number | null, side: FillSide) =>
    value === null ? null : toLedger(value, { kind: "price", szDecimals, side });
  const offset =
    intent.trailOffset === null ? null : toLedger(intent.trailOffset, { kind: "amount" });
  const activation = levelOf(intent.trailPrice, entrySide(direction));
  return {
    intent,
    direction,
    stop: levelOf(intent.stop, exitSide(direction)),
    takeProfit: levelOf(intent.limit, exitSide(direction)),
    trail:
      offset === null
        ? null
        : {
            offset,
            activation,
            extreme: previous?.trail?.extreme ?? (activation === null ? startPrice : null),
          },
  };
}

function computeTrailStop(exit: ArmedExit): BigNumber | null {
  const trail = exit.trail;
  if (trail === null || trail.extreme === null) return null;
  return exit.direction === "long"
    ? trail.extreme.minus(trail.offset)
    : trail.extreme.plus(trail.offset);
}

/** 触发区间（盘中检查按它比对 1m，SIGLA-1878）：价格跌到 `below` 或涨到 `above` 就会有离场单 / 强平触发。 */
export interface ExitBand {
  readonly below: BigNumber | null;
  readonly above: BigNumber | null;
}

/** 这张离场单当前的止损类价位（止损、追踪止损；追踪还没启动的不算）。 */
function stopLevels(exit: ArmedExit): BigNumber[] {
  const trailStop = computeTrailStop(exit);
  return [...(exit.stop === null ? [] : [exit.stop]), ...(trailStop === null ? [] : [trailStop])];
}

/**
 * 仓位的触发区间：多头跌到止损类价位与强平价里最高的、涨到止盈里最低的就会触发，空头相反。没有任何价位 → null。
 */
export function exitBand(
  direction: Direction,
  exits: readonly ArmedExit[],
  liquidation: BigNumber | null,
): ExitBand | null {
  const adverse = [...exits.flatMap(stopLevels), ...(liquidation === null ? [] : [liquidation])];
  const favorable = exits.flatMap((exit) => (exit.takeProfit === null ? [] : [exit.takeProfit]));
  const pick = (levels: BigNumber[], highest: boolean) =>
    levels.length === 0 ? null : highest ? BigNumber.max(...levels) : BigNumber.min(...levels);
  const band =
    direction === "long"
      ? { below: pick(adverse, true), above: pick(favorable, false) }
      : { below: pick(favorable, true), above: pick(adverse, false) };
  return band.below === null && band.above === null ? null : band;
}

/** 这一根里这张离场单是否触发（止损类优先于止盈）。 */
export function findExitHit(exit: ArmedExit, bar: LedgerBar): ExitHit | null {
  const long = exit.direction === "long";
  const trailStop = computeTrailStop(exit);
  const stops: { level: BigNumber; trigger: ExitTrigger }[] = [
    ...(exit.stop === null ? [] : [{ level: exit.stop, trigger: "stop" as const }]),
    ...(trailStop === null ? [] : [{ level: trailStop, trigger: "trailing_stop" as const }]),
  ];
  // 多头：价格往下走先碰到较高的止损；空头反之。
  const first = stops.sort((a, b) =>
    long ? compare(b.level, a.level) : compare(a.level, b.level),
  )[0];
  if (first !== undefined && (long ? bar.low.lte(first.level) : bar.high.gte(first.level))) {
    const gapped = long ? bar.open.lt(first.level) : bar.open.gt(first.level);
    return { exit, trigger: first.trigger, reference: gapped ? bar.open : first.level };
  }
  const takeProfit = exit.takeProfit;
  if (takeProfit !== null && (long ? bar.high.gte(takeProfit) : bar.low.lte(takeProfit))) {
    return { exit, trigger: "take_profit", reference: takeProfit };
  }
  return null;
}

/** 多张离场单同时触发时取最先成交的：止损类先于止盈；同类里多头取较高的止损 / 较低的止盈（空头相反）。 */
export function pickFirstExitHit(hits: readonly ExitHit[]): ExitHit | null {
  const isStop = (hit: ExitHit) => hit.trigger !== "take_profit";
  return (
    [...hits].sort((a, b) => {
      if (isStop(a) !== isStop(b)) return isStop(a) ? -1 : 1;
      const order = compare(a.reference, b.reference);
      return isStop(a) === (a.exit.direction === "long") ? -order : order;
    })[0] ?? null
  );
}

/** 本根没触发时，用本根的高 / 低推进追踪（下一根生效）。 */
export function advanceTrail(exit: ArmedExit, bar: LedgerBar): ArmedExit {
  const trail = exit.trail;
  if (trail === null) return exit;
  const long = exit.direction === "long";
  const favorable = long ? bar.high : bar.low;
  if (trail.extreme === null) {
    const reached =
      trail.activation !== null &&
      (long ? favorable.gte(trail.activation) : favorable.lte(trail.activation));
    return reached ? { ...exit, trail: { ...trail, extreme: favorable } } : exit;
  }
  const extreme = long
    ? BigNumber.max(trail.extreme, favorable)
    : BigNumber.min(trail.extreme, favorable);
  return { ...exit, trail: { ...trail, extreme } };
}
