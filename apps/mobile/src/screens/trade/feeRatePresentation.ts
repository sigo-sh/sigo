// 手续费率的展示口径（SIGLA-594）—— perps 与 spot 下单面共用一处，防止同一个 HL 费率在两张卡
// 印出两种精度。HL 发的是 0-1 小数 ratio，全程 BigNumber；缺省（首帧 / 未连钱包）诚实印 —，不臆造 0%。
import BigNumber from "bignumber.js";

import { formatRatioPercent, withThousands } from "@sigla/shared-kernel";

/** 缺数据占位（下单面所有摘要行同一枚字符）。 */
export const DASH = "—";

export function formatFeeRate(rate: string | undefined): string {
  if (rate === undefined) return DASH;
  return `${withThousands(formatRatioPercent(new BigNumber(rate), 3))}%`;
}
