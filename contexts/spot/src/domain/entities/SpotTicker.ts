/**
 * SpotTicker — 单个 spot 市场实时行情读模型（edge 归一化投影，parallel to perps Ticker）。
 *
 * 与 perps Ticker 的差异：
 *   - funding8h 恒 null；无 openInterest / oraclePx / premium（spot 无资金费）
 *   - 增 circulatingSupply → 派生 marketCap = markPx × circulatingSupply
 */
import BigNumber from "bignumber.js";

import { safeBN, safeBNNullable, type NumericInput } from "@sigla/shared-kernel/server";

import { calculateMidDailyChange } from "../calculators/calculateMidDailyChange";
import type { SpotAssetCtx } from "../SpotAssetCtx";

/** 同一价格源相对 prevDayPx 的 24h 涨跌（绝对差 + 比率，未格式化）。 */
export interface SpotDailyChange {
  readonly diff: BigNumber;
  readonly ratio: BigNumber;
}

export interface SpotTickerFields {
  readonly coin: string;
  readonly markPx: NumericInput;
  readonly prevDayPx: NumericInput;
  readonly dayNtlVlm: NumericInput;
  readonly circulatingSupply: NumericInput;
  readonly midPx?: NumericInput | null;
}

export class SpotTicker {
  readonly coin: string;
  readonly funding8h: null = null;
  readonly markPx: BigNumber;
  readonly prevDayPx: BigNumber;
  readonly dayNtlVlm: BigNumber;
  readonly circulatingSupply: BigNumber;
  readonly midPx: BigNumber | null;

  constructor(fields: SpotTickerFields) {
    this.coin = fields.coin;
    this.markPx = safeBN(fields.markPx);
    this.prevDayPx = safeBN(fields.prevDayPx);
    this.dayNtlVlm = safeBN(fields.dayNtlVlm);
    this.circulatingSupply = safeBN(fields.circulatingSupply);
    this.midPx = safeBNNullable(fields.midPx);
  }

  /** markPx 口径 24h 涨跌比率；prevDay ≤ 0 → 0。 */
  get priceChange24h(): BigNumber {
    if (this.prevDayPx.lte(0)) return new BigNumber(0);
    return this.markPx.minus(this.prevDayPx).dividedBy(this.prevDayPx);
  }

  /** 市值（USDC）= markPx × circulatingSupply。 */
  get marketCap(): BigNumber {
    return this.markPx.multipliedBy(this.circulatingSupply);
  }

  /** 收藏行情的 mid-vs-prevDayPx 日变化，与 Mark 口径独立。 */
  get midDailyChange(): SpotDailyChange | null {
    return calculateMidDailyChange(this.midPx, this.prevDayPx);
  }

  /** markPx 口径 24h 涨跌（绝对差 + 比率）；prevDay ≤ 0 → null。 */
  get dailyChange(): SpotDailyChange | null {
    if (this.prevDayPx.lte(0)) return null;
    const diff = this.markPx.minus(this.prevDayPx);
    return { diff, ratio: this.priceChange24h };
  }
}

/** 从 SpotAssetCtx DTO 构造 SpotTicker（读边界归一化）。 */
export function spotTickerFromAssetCtx(ctx: SpotAssetCtx): SpotTicker {
  return new SpotTicker({
    coin: ctx.coin,
    markPx: ctx.markPx,
    prevDayPx: ctx.prevDayPx,
    dayNtlVlm: ctx.dayNtlVlm,
    circulatingSupply: ctx.circulatingSupply,
    midPx: ctx.midPx,
  });
}
