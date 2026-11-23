import BigNumber from "bignumber.js";

/**
 * standard 传 perp withdrawable、hold=0；unified 传 spot USDC total/hold。
 * unified 余额权威源：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes
 */
export function availableLiveUsdc(
  total: string,
  hold: string,
  afterMaintenance: string | null,
): string {
  let available = new BigNumber(total).minus(hold);
  // shortcut: 文档未定义两种可用量的边界，保守取较小值；HL 澄清后按权威规则更新。
  if (afterMaintenance !== null && available.gt(afterMaintenance))
    available = new BigNumber(afterMaintenance);
  return available.isNegative() ? "0" : available.toFixed();
}
