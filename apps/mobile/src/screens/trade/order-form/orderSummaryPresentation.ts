// 下单摘要的共享展示口径（主表 Scale 阶梯摘要与下单确认 sheet 共用，防止两处各写一份悄悄漂移）。
import type BigNumber from "bignumber.js";

import type { PerpMarket, ScaleSuborder } from "@sigla/perps";
import { formatWireQuote } from "@sigla/shared-kernel";

// 占位符与费率格式化已上提到 `trade/feeRatePresentation`（现货下单面同样要用），此处只透传，
// 免得两处各印一种精度。
import { DASH, formatFeeRate } from "../feeRatePresentation";

export { DASH, formatFeeRate };

/**
 * 预估费用金额展示（下单主表 TWAP 摘要与确认页共用，SIGLA-496）。
 *
 * 缺投影（费率档 / 参考价 / 数量任一不足）时诚实印 —，不把缺数据伪造成 `0.00`；
 * 非零但不足一分时印 `<0.01 USDC`，否则舍入后同样是 `0.00`——那和「零费用」不可区分。
 * 数值本身来自 Order Ticket 投影，本函数只格式化，不做任何算术。
 */
export function formatEstimatedFee(market: PerpMarket, fee: BigNumber | undefined): string {
  if (fee === undefined) return DASH;
  if (fee.gt(0) && fee.lt("0.01")) return "<0.01 USDC";
  return `${formatWireQuote(fee)} USDC`;
}

/**
 * Scale 单腿展示：`0.00020 BTC @ 90,000`（量补齐 lot 位、价按当前量级补齐展示位）。
 * 价格不缀 USDC：下单面板只有半屏宽，缀上会挤到换行；同卡的 Price Step / Order value
 * 两行都带 USDC，报价币种在上下文里已无歧义。
 */
export function formatScaleLeg(market: PerpMarket, leg: ScaleSuborder): string {
  const size = market.formatSizeFormatted(leg.size);
  const price = market.formatOfficialPriceFormattedForDisplay(leg.price, leg.price);
  return `${size} ${market.coin} @ ${price}`;
}
