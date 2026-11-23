// 现货下单费用投影 —— 确认页要印的两件事：**这笔按哪一档费率成交**、**要花多少手续费**。
//
// 两者都是业务派生，不能在渲染层现算（`orderValue × rate` 写进 JSX 就是把公式漏进 UI，见
// docs/architecture/entity-of-ddd.md）。确认页 view model 的其余部分（按 kind 的订单行、生效 TIF、总量）
// 在 `spotOrderConfirmation.ts` 定稿，本文件只留费率档与费用公式。
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

/** 现货两档费率（0-1 小数 ratio 原样传入，本文件不做单位换算）；ticket 传入的是本单适用费率。 */
export interface SpotOrderConfirmationFeeRates {
  readonly takerRate?: string;
  readonly makerRate?: string;
}

export type SpotOrderConfirmationTif = "Gtc" | "Ioc" | "Alo" | null;

/** 确认页费率档：ALO（含 chase 每条追价腿）走 maker，其余走 taker——与预估费用挑费率同一条判据。 */
export type SpotOrderConfirmationFeeTier = "maker" | "taker";

export interface SpotOrderConfirmationFee {
  readonly tier: SpotOrderConfirmationFeeTier;
  /** 本笔生效的那一档费率（ratio 原样）；费率未到时 undefined，**不补 0**。 */
  readonly rate: string | undefined;
  /** 两档费率原样回传（确认页的「费率说明」要同时报两档）。 */
  readonly rates: SpotOrderConfirmationFeeRates;
  /** 本单预估费用 = 订单价值 × 生效费率；任一缺失（或费率为返佣负值）⇒ undefined。 */
  readonly estimated: BigNumber | undefined;
}

export function summarizeSpotOrderFee(input: {
  readonly tif: SpotOrderConfirmationTif;
  readonly orderValue: BigNumber | undefined;
  readonly feeRates: SpotOrderConfirmationFeeRates | undefined;
}): SpotOrderConfirmationFee {
  const tier = input.tif === "Alo" ? "maker" : "taker";
  const rate = tier === "maker" ? input.feeRates?.makerRate : input.feeRates?.takerRate;
  const parsedRate = safeBN(rate);
  const estimated =
    input.orderValue !== undefined &&
    rate !== undefined &&
    parsedRate.isFinite() &&
    parsedRate.gte(0)
      ? input.orderValue.times(parsedRate)
      : undefined;
  return { tier, rate, rates: input.feeRates ?? {}, estimated };
}
