/**
 * Ticker entity — 单个 perp 市场实时行情的读模型（边界归一化投影，模板同 Position）。
 *
 * 来源：`AssetCtx` DTO（HL `metaAndAssetCtxs` / `activeAssetCtx`，全 string 字段）。
 * 目的：把行情派生（24h 涨跌、OI 名义价值、排序键）从 UI 闭包收编到唯一一处，
 * 全程 BigNumber——此前 SymbolSelector 的 parseFloat 涨跌/排序与 OI cell、
 * MarketHeaderView 的裸算是同一组公式的三份拷贝。
 *
 * 设计要点：
 * - 只做归一化 + 内禀派生；**格式化（百分比串/缩写/着色）留 UI**（硬规则）
 * - `dailyChange` 保留行情头/市场发现的 Mark 口径；收藏使用 `midDailyChange`
 * - 字段缺失 / NaN → 0（safeBN 守卫）；midPx / premium 保留 HL null 语义
 */
import type BigNumber from "bignumber.js";

import { safeBN, safeBNNullable, type NumericInput } from "@sigla/shared-kernel/server";

import { calculateMidDailyChange } from "../calculators/calculateMidDailyChange";
import type { AssetCtx } from "./AssetCtx";

/** 同一价格源相对 prevDayPx 的 24h 涨跌（绝对差 + 比率，未格式化）。 */
export interface DailyChange {
  readonly diff: BigNumber;
  readonly ratio: BigNumber;
}

export interface TickerFields {
  readonly coin: string;
  readonly markPx: NumericInput;
  readonly prevDayPx: NumericInput;
  /** Funding rate（per hour）。 */
  readonly funding: NumericInput;
  /** 全市场未平仓合约量（base coin 计价）。 */
  readonly openInterest: NumericInput;
  /** 24h 名义成交量（USDC）。 */
  readonly dayNtlVlm: NumericInput;
  /** 24h 币本位成交量（base coin）。HL `dayBaseVlm`；WS 老 payload 可能缺，故可选。 */
  readonly dayBaseVlm?: NumericInput;
  readonly oraclePx: NumericInput;
  /** 中间价；新上 / 无流动性 coin 为 null。 */
  readonly midPx?: NumericInput;
  /** Premium（mark − oracle 派生量）；可能为 null。 */
  readonly premium?: NumericInput;
}

export class Ticker {
  readonly coin: string;
  readonly markPx: BigNumber;
  readonly prevDayPx: BigNumber;
  readonly funding: BigNumber;
  readonly openInterest: BigNumber;
  readonly dayNtlVlm: BigNumber;
  readonly dayBaseVlm: BigNumber;
  readonly oraclePx: BigNumber;
  readonly midPx: BigNumber | null;
  readonly premium: BigNumber | null;
  /** 24h 名义成交量来自有效有限值；与真实 0 区分。 */
  readonly isDayNtlVlmAvailable: boolean;
  /** 24h 币本位成交量来自有效有限值；与真实 0、与字段缺失区分。 */
  readonly isDayBaseVlmAvailable: boolean;
  /** OI 名义额的数量与标记价均来自有效有限值；与真实 0 区分。 */
  readonly isOiUsdAvailable: boolean;
  private readonly isDailyChangeAvailable: boolean;

  constructor(fields: TickerFields) {
    this.coin = fields.coin;
    this.markPx = safeBN(fields.markPx);
    this.prevDayPx = safeBN(fields.prevDayPx);
    this.funding = safeBN(fields.funding);
    this.openInterest = safeBN(fields.openInterest);
    this.dayNtlVlm = safeBN(fields.dayNtlVlm);
    this.dayBaseVlm = safeBN(fields.dayBaseVlm ?? 0);
    this.oraclePx = safeBN(fields.oraclePx);
    this.midPx = safeBNNullable(fields.midPx);
    this.premium = safeBNNullable(fields.premium);
    this.isDayNtlVlmAvailable = isFiniteNumericInput(fields.dayNtlVlm);
    this.isDayBaseVlmAvailable =
      fields.dayBaseVlm !== undefined && isFiniteNumericInput(fields.dayBaseVlm);
    this.isOiUsdAvailable =
      isFiniteNumericInput(fields.openInterest) && isFiniteNumericInput(fields.markPx);
    this.isDailyChangeAvailable =
      isFiniteNumericInput(fields.markPx) &&
      isFiniteNumericInput(fields.prevDayPx) &&
      this.prevDayPx.gt(0);
  }

  /** OI 名义价值（USDC）= openInterest × markPx。排序键与 OI 展示共用。 */
  get oiUsd(): BigNumber {
    return this.openInterest.multipliedBy(this.markPx);
  }

  /**
   * 8 小时 funding 小数比率；百分比转换留给 UI。
   * https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding
   */
  get funding8h(): BigNumber {
    return this.funding.multipliedBy(8);
  }

  /** 收藏行情的 mid-vs-prevDayPx 日变化，与 Mark 口径独立。 */
  get midDailyChange(): DailyChange | null {
    return calculateMidDailyChange(this.midPx, this.prevDayPx);
  }

  /** Mark-vs-prevDayPx 日变化；原始价格无效或 prevDayPx ≤ 0 时保持未就绪。 */
  get dailyChange(): DailyChange | null {
    if (!this.isDailyChangeAvailable) return null;
    const diff = this.markPx.minus(this.prevDayPx);
    return { diff, ratio: diff.dividedBy(this.prevDayPx) };
  }
}

function isFiniteNumericInput(value: NumericInput): boolean {
  const normalized = safeBNNullable(value);
  return normalized !== null && normalized.isFinite();
}

/** 从 `AssetCtx` DTO 构造 Ticker（读边界归一化）。 */
export function tickerFromAssetCtx(coin: string, ctx: AssetCtx): Ticker {
  return new Ticker({
    coin,
    markPx: ctx.markPx,
    prevDayPx: ctx.prevDayPx,
    funding: ctx.funding,
    openInterest: ctx.openInterest,
    dayNtlVlm: ctx.dayNtlVlm,
    dayBaseVlm: ctx.dayBaseVlm,
    oraclePx: ctx.oraclePx,
    midPx: ctx.midPx,
    premium: ctx.premium,
  });
}
