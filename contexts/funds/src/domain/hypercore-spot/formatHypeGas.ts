import type BigNumber from "bignumber.js";

import { withThousands } from "@sigla/shared-kernel";

/** HyperEVM route 的 gas 是 HYPE token 数量（8dp wei 口径），不是 quote 金额，不走 ADR-0132 四门。 */
export function formatHypeGas(value: BigNumber): string {
  return withThousands(value.toFixed(8));
}
