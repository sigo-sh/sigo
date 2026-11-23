// token 数量展示格式化（现货余额等）—— 按该 token 的 `weiDecimals` **向下**取整后印，去掉补零。
//
// 向下取整是硬要求：余额是「你有多少」，四舍五入会把 0.99999 印成 1.0000，读者据此下单必然
// 被内核拒。精度取 weiDecimals（token 的最小单位），不取市场的 szDecimals——后者是**下单**
// 步长，拿它印余额会把小于一个 lot 的 dust 抹成 0，也与官方 Balances 的口径对不上。
//
// 纯展示层格式化：入参已是 BigNumber，此处只 decimalPlaces + 数字门面 withThousands，不参与任何金融算术。
import BigNumber from "bignumber.js";

import { withThousands } from "@sigla/shared-kernel";

/** token metadata 还没到时的回落精度（仍然向下取整，只会少印不会多印）。 */
const FALLBACK_DECIMALS = 4;

export function formatTokenAmount(value: BigNumber, weiDecimals: number | null): string {
  const decimals = weiDecimals ?? FALLBACK_DECIMALS;
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- token 数量按 weiDecimals 向下取整，不是 quote 金额（四门恒 2dp，会把 dust 抹平）
  return withThousands(value.decimalPlaces(decimals, BigNumber.ROUND_DOWN).toFixed());
}
