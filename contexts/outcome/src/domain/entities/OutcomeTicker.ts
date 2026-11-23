import BigNumber from "bignumber.js";

import {
  outcomeChancePercent,
  outcomeDailyChange,
  type OutcomeDailyChange,
} from "../calculators/outcomeHeaderStats";

/** activeSpotAssetCtx 的 Outcome 侧 DTO；缺字段保持 null，不用零填空。 */
export interface OutcomeAssetCtx {
  readonly coin: string;
  readonly markPx: string | null;
  readonly midPx: string | null;
  readonly prevDayPx: string | null;
  readonly dayNtlVlm: string | null;
  readonly dayBaseVlm: string | null;
  readonly circulatingSupply: string | null;
}

function finite(value: string | null): BigNumber | null {
  if (value === null || value.trim() === "") return null;
  const parsed = new BigNumber(value);
  return parsed.isFinite() ? parsed : null;
}

function nonNegative(value: string | null): BigNumber | null {
  const parsed = finite(value);
  return parsed !== null && parsed.isGreaterThanOrEqualTo(0) ? parsed : null;
}

/** 单侧行情的归一化读模型；在 feed 写边界构造一次，浏览和订单实体不受影响。 */
export class OutcomeTicker {
  readonly coin: string;
  readonly mark: BigNumber | null;
  readonly price: BigNumber | null;
  readonly chancePercent: BigNumber | null;
  readonly dailyChange: OutcomeDailyChange | null;
  readonly quoteVolume: BigNumber | null;
  readonly baseVolume: BigNumber | null;
  readonly circulatingSupply: BigNumber | null;

  constructor(ctx: OutcomeAssetCtx) {
    this.coin = ctx.coin;
    this.mark = finite(ctx.markPx);
    // 官方 Nd 先 mid??mark 再判断非零；非法 mid 不回退 mark，也不经下单实体 clamp。
    const price = finite(ctx.midPx ?? ctx.markPx);
    this.price = price !== null && !price.isZero() ? price : null;
    this.chancePercent = outcomeChancePercent(this.mark);
    this.dailyChange = outcomeDailyChange(this.mark, finite(ctx.prevDayPx));
    this.quoteVolume = nonNegative(ctx.dayNtlVlm);
    this.baseVolume = nonNegative(ctx.dayBaseVlm);
    this.circulatingSupply = nonNegative(ctx.circulatingSupply);
  }
}
