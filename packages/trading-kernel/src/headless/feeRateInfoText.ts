/**
 * 下单确认 / 摘要里手续费的说明句（taker / maker 各一句；maker 负费率讲返佣）。perps / spot / outcome 共用，
 * 费率串的百分比格式取自 `formatFeeRatePercent`，缺值显示 `--`。
 */
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import { formatFeeRatePercent, formatMakerFeePercent } from "../order-ticket/orderTicketFeeDisplay";

export function feeRateInfoText(
  takerRate: string | undefined,
  makerRate: string | undefined,
  digits: number,
  i18n: I18n,
): string {
  const takerFee = formatFeeRatePercent(takerRate, digits);
  const { percent: makerFee, isRebate } = formatMakerFeePercent(makerRate, digits);
  const takerSentence = i18n._(msg({ message: `Taker orders pay a ${ph({ takerFee })} fee.` }));
  const makerSentence = isRebate
    ? i18n._(msg({ message: `Maker orders receive a ${ph({ makerFee })} rebate.` }))
    : i18n._(msg({ message: `Maker orders pay a ${ph({ makerFee })} fee.` }));
  return `${takerSentence} ${makerSentence}`;
}
