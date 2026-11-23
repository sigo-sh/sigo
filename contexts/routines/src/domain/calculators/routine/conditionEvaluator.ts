import BigNumber from "bignumber.js";
import { z } from "zod";

import { ratioToPct } from "@sigla/agent-tooling";
import { safeBN } from "@sigla/shared-kernel/server";

import type { ConditionState } from "../../entities/routine";
import type { Condition, HlCondition } from "../../value-objects/routine/condition";
import type { MailboxReading } from "../../value-objects/routine/connectorFacts";
import type { CalendarHitEvent, EmailHitMessage } from "../../value-objects/routine/runHit";
import {
  evaluateCalendarUpcoming,
  type CalendarConnectionReading,
} from "./connector/calendarUpcoming";
import { evaluateEmailReceived } from "./connector/emailReceived";

// 条件评估器（SIGLA-1644）：`evaluate(条件, 状态, 读数) → { hit, observed, threshold, nextState }`，纯函数、不读 IO。
//
// - **读数**（`CheckReading`）是一次检查读到的事实，由 application 用 perps / portfolio 的 `/server` 门公式算好
//  （强平距离、保证金率不在这里重写）；本文件只做阈值比较、待命状态机与回差。
// - **按穿越触发**：待命且成立 → 命中并退出待命；退出待命后指标退回阈值另一侧、越过回差才重新待命。一次检查至多一次
//   状态迁移（重新待命的那一拍不命中），免得一个窗口里「先回落、后又冲上去」被拆成两次判定。
// - **基线**：`baselinePending` 的那一拍只记读数（价格窗口起点 / 仓位快照）、不命中、不动待命（恢复 / 唤醒 / 新建后首检）。
// - **仓位异动**是事件型：与上次快照比，每次有变化即命中、快照每拍更新，故不需要回差，待命恒为 true。
//
// 指标口径：`liquidation_distance` 取所选仓位里最近的那个（「任一仓位」= 最危险的那个）；`funding_rate` 取所选币里对
// 指定方向最不利的那个；`margin_ratio` 是账户级。funding 正值 = 多头付空头
//（https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding）。

/** 各 kind 的内置回差（相对阈值，用户不可调）。价格类收得紧：BTC 60000 的 1% 已是 600 美元。 */
export const CONDITION_HYSTERESIS = {
  price_cross: "0.01",
  liquidation_distance: "0.1",
  margin_ratio: "0.1",
  funding_rate: "0.1",
} as const satisfies Partial<Record<Condition["kind"], string>>;

/** 价格穿越的 K 线窗口最多回看几个检查间隔：检查失败退避 / 平台故障之后不翻出过期的穿越（不补跑）。 */
export const PRICE_WINDOW_MAX_INTERVALS = 2;

const MINUTE_MS = 60_000;

/**
 * 价格穿越的 K 线窗口起点（毫秒）：上次检查时刻，最早不早于 `PRICE_WINDOW_MAX_INTERVALS` 个间隔前。评估器按它裁窗口，
 * application 按它（各条件取最早）定 `candleSnapshot` 的起点。
 */
export function priceWindowStart(
  snapshot: EvaluatorSnapshot | null,
  checkedAt: number,
  intervalMin: number,
): number {
  const earliest = checkedAt - PRICE_WINDOW_MAX_INTERVALS * intervalMin * MINUTE_MS;
  return snapshot === null ? earliest : Math.max(Date.parse(snapshot.checkedAt), earliest);
}

/** 1m K 线（开盘时刻 + 高低收，十进制字符串）。 */
export interface MinuteCandle {
  readonly openTime: number;
  readonly high: string;
  readonly low: string;
  readonly close: string;
}

/** 一个主 DEX 仓位在检查时刻的读数。 */
export interface PositionReading {
  /** 带符号的仓位数量（> 0 多、< 0 空）。 */
  readonly szi: string;
  /** perps `calcLiquidationDistance`（比值，0.1 = 10%）；没有强平价 / 没有 mark → null（不成立）。 */
  readonly liquidationDistance: string | null;
}

export interface AccountReading {
  /** 读数时刻（ISO）：perps 的账户读模型不带 `clearinghouseState.time`，取这一拍读到它的时刻。 */
  readonly dataTime: string;
  /** 非空仓位，按币。 */
  readonly positions: ReadonlyMap<string, PositionReading>;
  /** portfolio `marginRatioFromAccountModeSummary`（比值，与 App 账户卡同口径）；算不出 → null。 */
  readonly marginRatio: string | null;
}

export interface FundingReading {
  readonly dataTime: string;
  /** `metaAndAssetCtxs` 的当前小时 funding（比值，正 = 多付空），按币。 */
  readonly hourlyRates: ReadonlyMap<string, string>;
}

/** 一次检查（一个节拍）读到的全部事实；只含本拍条件用得到的数据源。 */
export interface CheckReading {
  readonly checkedAt: string;
  /** 该节拍的检查间隔（价格窗口的回看上限）。 */
  readonly intervalMin: number;
  /** 1m K 线（升序），按币；只有价格穿越要。 */
  readonly candles?: ReadonlyMap<string, readonly MinuteCandle[]>;
  readonly account?: AccountReading;
  readonly funding?: FundingReading;
  /** 日程临近（ADR-0297）：按连接 id，每个连接这一拍只读一次。 */
  readonly calendars?: ReadonlyMap<string, CalendarConnectionReading>;
  /** 收到邮件（ADR-0297 §4）：按连接 id 的 Gmail 增量，每个连接这一拍只读一次。 */
  readonly mailboxes?: ReadonlyMap<string, MailboxReading>;
}

/**
 * `condition_states.snapshot_json`：上次检查时刻（价格窗口起点）+ 上次仓位（仓位异动对比）+ 日程临近已命中过的日程（键 = 事件 id + 开始时刻，
 * 值 = 开始时刻 ISO，开始过了即清）+ 收到邮件的增量游标（Gmail `historyId`）。
 */
export const EvaluatorSnapshotSchema = z.strictObject({
  v: z.literal(1),
  checkedAt: z.iso.datetime(),
  positions: z.record(z.string(), z.string()).optional(),
  fired: z.record(z.string(), z.iso.datetime()).optional(),
  historyId: z
    .string()
    .regex(/^\d{1,20}$/)
    .optional(),
});
export type EvaluatorSnapshot = z.infer<typeof EvaluatorSnapshotSchema>;

export interface ConditionRuntimeState {
  readonly armed: boolean;
  readonly baselinePending: boolean;
  readonly snapshot: EvaluatorSnapshot | null;
}

export interface ConditionEvaluation {
  readonly hit: boolean;
  /** 命中的那个币；账户级（保证金率）或没有可判定对象 → null。 */
  readonly coin: string | null;
  /** 观测值；没有可判定对象 → null。单位见 `hitUnits`。 */
  readonly observed: string | null;
  readonly threshold: string;
  /** 观测值所依据数据的时刻（K 线 / clearinghouseState / assetCtxs / events.list）。 */
  readonly dataTime: string;
  /** 日程临近命中的日程（(a)(b) 字段）；其余 kind 没有。 */
  readonly events?: readonly CalendarHitEvent[];
  /** 收到邮件命中的邮件（(a)(b) 字段）；其余 kind 没有。 */
  readonly emails?: readonly EmailHitMessage[];
  readonly nextState: ConditionRuntimeState;
}

/** 从库里的条件状态取评估器视角（快照形状不对 = 旧版本 / 脏数据，当没有快照，下一拍重建）。 */
export function runtimeStateOf(state: ConditionState | null): ConditionRuntimeState {
  if (state === null) return { armed: true, baselinePending: true, snapshot: null };
  const parsed = EvaluatorSnapshotSchema.safeParse(state.snapshot);
  return {
    armed: state.armed,
    baselinePending: state.baselinePending,
    snapshot: parsed.success ? parsed.data : null,
  };
}

/** 一个指标在本拍的比较结果：成立 / 已越过回差可重新待命 / 都不是（含没有可判定对象）。 */
interface Metric {
  readonly coin: string | null;
  readonly observed: string | null;
  readonly threshold: string;
  readonly dataTime: string;
  readonly satisfied: boolean;
  readonly cleared: boolean;
}

export function evaluate(
  condition: Condition,
  state: ConditionRuntimeState,
  reading: CheckReading,
): ConditionEvaluation {
  if (condition.kind === "position_change")
    return evaluatePositionChange(condition, state, reading);
  if (condition.kind === "calendar_upcoming")
    return evaluateCalendarUpcoming(condition, state, reading);
  if (condition.kind === "email_received") return evaluateEmailReceived(condition, state, reading);

  const snapshot: EvaluatorSnapshot = { v: 1, checkedAt: reading.checkedAt };
  const metric = metricOf(condition, state, reading);
  if (state.baselinePending || metric === null) {
    // 基线拍 / 本拍没有可判定的数据（如该币没有 K 线）：不命中、不迁移；价格窗口起点只在真读到 K 线时前移。
    const keepWindow = metric === null && condition.kind === "price_cross";
    return {
      hit: false,
      coin: null,
      observed: null,
      threshold: thresholdOf(condition),
      dataTime: reading.checkedAt,
      nextState: {
        armed: state.armed,
        baselinePending: metric === null ? state.baselinePending : false,
        snapshot: keepWindow ? state.snapshot : snapshot,
      },
    };
  }
  const hit = state.armed && metric.satisfied;
  const armed = state.armed ? !metric.satisfied : metric.cleared;
  // 价格类在重新待命的那一拍把窗口起点推到下一分钟：窗口含「上次检查所在那根」K 线，不推的话，重新待命前那根里已经
  // 报过 / 回落过的插针会在下一拍被再判一次。
  const rearmed = !state.armed && armed && condition.kind === "price_cross";
  return {
    hit,
    coin: metric.coin,
    observed: metric.observed,
    threshold: metric.threshold,
    dataTime: metric.dataTime,
    nextState: {
      armed,
      baselinePending: false,
      snapshot: rearmed ? { v: 1, checkedAt: nextMinute(reading.checkedAt) } : snapshot,
    },
  };
}

/** 下一个整分钟（ISO）；正好落在整分钟上则不动。 */
function nextMinute(iso: string): string {
  const ms = Date.parse(iso);
  const sinceMinute = ms % MINUTE_MS;
  return new Date(sinceMinute === 0 ? ms : ms - sinceMinute + MINUTE_MS).toISOString();
}

/** 所选对象都判不了（没仓位 / 都没有强平价 / 算不出比率）= 风险消失：不成立、可重新待命。 */
function unjudgeable(threshold: string, dataTime: string): Metric {
  return { coin: null, observed: null, threshold, dataTime, satisfied: false, cleared: true };
}

function thresholdOf(condition: Exclude<HlCondition, { kind: "position_change" }>): string {
  switch (condition.kind) {
    case "price_cross":
      return condition.price;
    case "liquidation_distance":
      return condition.thresholdPct;
    case "margin_ratio":
      return condition.threshold;
    case "funding_rate":
      return condition.hourlyRatePct;
  }
}

function metricOf(
  condition: Exclude<HlCondition, { kind: "position_change" }>,
  state: ConditionRuntimeState,
  reading: CheckReading,
): Metric | null {
  switch (condition.kind) {
    case "price_cross":
      return priceMetric(condition, state, reading);
    case "liquidation_distance":
      return liquidationMetric(condition, reading);
    case "margin_ratio":
      return marginMetric(condition, reading);
    case "funding_rate":
      return fundingMetric(condition, reading);
  }
}

/** 相对阈值的回差带边界：`threshold × (1 ± h)`。 */
function band(threshold: BigNumber, kind: keyof typeof CONDITION_HYSTERESIS, sign: 1 | -1) {
  return threshold.times(safeBN(1).plus(safeBN(CONDITION_HYSTERESIS[kind]).times(sign)));
}

/**
 * 价格穿越：上次检查以来的 1m K 线 high / low 穿过价格即成立（插针后回落也算）；重新待命看窗口末根收盘是否退到回差带外。
 * 窗口 = 收盘晚于上次检查的 K 线（含上次检查所在那根），起点最早不早于 `PRICE_WINDOW_MAX_INTERVALS` 个间隔前。
 */
function priceMetric(
  condition: Extract<Condition, { kind: "price_cross" }>,
  state: ConditionRuntimeState,
  reading: CheckReading,
): Metric | null {
  const checkedAt = Date.parse(reading.checkedAt);
  const windowStart = priceWindowStart(state.snapshot, checkedAt, reading.intervalMin);
  const window = (reading.candles?.get(condition.coin) ?? []).filter(
    (candle) => candle.openTime + MINUTE_MS > windowStart && candle.openTime <= checkedAt,
  );
  const last = window.at(-1);
  if (last === undefined) return null;
  const price = safeBN(condition.price);
  const above = condition.direction === "above";
  const extreme = window.reduce(
    (acc, candle) => {
      const value = safeBN(above ? candle.high : candle.low);
      return above ? BigNumber.max(acc, value) : BigNumber.min(acc, value);
    },
    safeBN(above ? last.high : last.low),
  );
  const close = safeBN(last.close);
  return {
    coin: condition.coin,
    observed: extreme.toFixed(),
    threshold: condition.price,
    dataTime: new Date(last.openTime).toISOString(),
    satisfied: above ? extreme.gte(price) : extreme.lte(price),
    cleared: above
      ? close.lt(band(price, "price_cross", -1))
      : close.gt(band(price, "price_cross", 1)),
  };
}

/** 选中的仓位（`coin` = 那一个币；`held` = 当前全部持仓）。 */
function targetPositions(
  target: { readonly scope: "coin"; readonly coin: string } | { readonly scope: "held" },
  positions: ReadonlyMap<string, PositionReading>,
): [string, PositionReading][] {
  if (target.scope === "held") return [...positions.entries()];
  const position = positions.get(target.coin);
  return position === undefined ? [] : [[target.coin, position]];
}

/**
 * 强平距离 ≤ 阈值即成立；取所选仓位里最近的那个，`liquidationPx` null 的仓位不参与（不成立）。所选仓位都判不了
 *（没仓位 / 都没有强平价）= 风险消失，可重新待命。
 */
function liquidationMetric(
  condition: Extract<Condition, { kind: "liquidation_distance" }>,
  reading: CheckReading,
): Metric | null {
  const account = reading.account;
  if (account === undefined) return null;
  const threshold = safeBN(condition.thresholdPct).dividedBy(100);
  let nearest: { coin: string; distance: BigNumber } | null = null;
  for (const [coin, position] of targetPositions(condition.target, account.positions)) {
    if (position.liquidationDistance === null) continue;
    const distance = safeBN(position.liquidationDistance);
    if (nearest === null || distance.lt(nearest.distance)) nearest = { coin, distance };
  }
  if (nearest === null) return unjudgeable(condition.thresholdPct, account.dataTime);
  return {
    coin: nearest.coin,
    observed: ratioToPct(nearest.distance),
    threshold: condition.thresholdPct,
    dataTime: account.dataTime,
    satisfied: nearest.distance.lte(threshold),
    cleared: nearest.distance.gt(band(threshold, "liquidation_distance", 1)),
  };
}

/** 保证金率 ≥ 阈值即成立（1 即强平线）；算不出（没有可用的账户摘要）= 判不了，可重新待命。 */
function marginMetric(
  condition: Extract<Condition, { kind: "margin_ratio" }>,
  reading: CheckReading,
): Metric | null {
  const account = reading.account;
  if (account === undefined) return null;
  const threshold = safeBN(condition.threshold);
  if (account.marginRatio === null) return unjudgeable(condition.threshold, account.dataTime);
  const ratio = safeBN(account.marginRatio);
  return {
    coin: null,
    observed: ratio.toFixed(4, BigNumber.ROUND_HALF_UP),
    threshold: condition.threshold,
    dataTime: account.dataTime,
    satisfied: ratio.gte(threshold),
    cleared: ratio.lt(band(threshold, "margin_ratio", -1)),
  };
}

/**
 * funding：按方向折成「对该方向的费率」（多付 = rate、空付 = −rate、任一 = |rate|、不利 = 按持仓方向，没仓位不判），
 * 所选币里取最大者，≥ 阈值即成立。
 */
function fundingMetric(
  condition: Extract<Condition, { kind: "funding_rate" }>,
  reading: CheckReading,
): Metric | null {
  const funding = reading.funding;
  if (funding === undefined) return null;
  const positions = reading.account?.positions;
  if (
    (condition.side === "adverse" || condition.target.scope === "held") &&
    positions === undefined
  ) {
    return null;
  }
  const coins =
    condition.target.scope === "coin" ? [condition.target.coin] : [...(positions?.keys() ?? [])];
  const threshold = safeBN(condition.hourlyRatePct).dividedBy(100);
  let worst: { coin: string; rate: BigNumber } | null = null;
  for (const coin of coins) {
    const raw = funding.hourlyRates.get(coin);
    if (raw === undefined) continue;
    const rate = directedRate(safeBN(raw), condition.side, positions?.get(coin));
    if (rate === null) continue;
    if (worst === null || rate.gt(worst.rate)) worst = { coin, rate };
  }
  if (worst === null) return unjudgeable(condition.hourlyRatePct, funding.dataTime);
  return {
    coin: worst.coin,
    observed: ratioToPct(worst.rate),
    threshold: condition.hourlyRatePct,
    dataTime: funding.dataTime,
    satisfied: worst.rate.gte(threshold),
    cleared: worst.rate.lt(band(threshold, "funding_rate", -1)),
  };
}

function directedRate(
  rate: BigNumber,
  side: Extract<Condition, { kind: "funding_rate" }>["side"],
  position: PositionReading | undefined,
): BigNumber | null {
  switch (side) {
    case "long_pays":
      return rate;
    case "short_pays":
      return rate.negated();
    case "either":
      return rate.abs();
    case "adverse": {
      if (position === undefined) return null;
      return safeBN(position.szi).gt(0) ? rate : rate.negated();
    }
  }
}

/**
 * 仓位异动：与上次快照比，开仓 / 平仓 / 反手恒算；给了 `sizeChangePct` 时同向增减超过该百分比也算。多个币同时变按币名
 * 取第一个报（模型写解读时会读账户总览看全貌）。observed = 现在的 szi、threshold = 上次的 szi。
 */
function evaluatePositionChange(
  condition: Extract<Condition, { kind: "position_change" }>,
  state: ConditionRuntimeState,
  reading: CheckReading,
): ConditionEvaluation {
  const account = reading.account;
  const threshold = condition.sizeChangePct ?? "0";
  if (account === undefined) {
    return {
      hit: false,
      coin: null,
      observed: null,
      threshold,
      dataTime: reading.checkedAt,
      nextState: state,
    };
  }
  const positions = Object.fromEntries(
    [...account.positions.entries()].map(([coin, position]) => [coin, position.szi]),
  );
  const nextState: ConditionRuntimeState = {
    armed: true,
    baselinePending: false,
    snapshot: { v: 1, checkedAt: reading.checkedAt, positions },
  };
  const previous = state.snapshot?.positions;
  if (state.baselinePending || previous === undefined) {
    return {
      hit: false,
      coin: null,
      observed: null,
      threshold,
      dataTime: account.dataTime,
      nextState,
    };
  }
  const coins =
    condition.target.scope === "coin"
      ? [condition.target.coin]
      : [...new Set([...Object.keys(previous), ...Object.keys(positions)])].sort();
  for (const coin of coins) {
    const before = safeBN(previous[coin] ?? "0");
    const after = safeBN(positions[coin] ?? "0");
    if (changed(before, after, condition.sizeChangePct)) {
      return {
        hit: true,
        coin,
        observed: after.toFixed(),
        threshold: before.toFixed(),
        dataTime: account.dataTime,
        nextState,
      };
    }
  }
  return {
    hit: false,
    coin: null,
    observed: null,
    threshold,
    dataTime: account.dataTime,
    nextState,
  };
}

function changed(before: BigNumber, after: BigNumber, sizeChangePct: string | undefined): boolean {
  if (before.isZero() || after.isZero()) return !before.eq(after); // 开仓 / 平仓
  if (before.isPositive() !== after.isPositive()) return true; // 反手
  if (sizeChangePct === undefined) return false;
  return after.minus(before).abs().dividedBy(before.abs()).times(100).gte(sizeChangePct);
}
