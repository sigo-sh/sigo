/**
 * usdcPrecision —— 逐仓保证金金额的 USDC 精度舍位（HL `updateIsolatedMargin.ntli` = 整数微 USDC，6 位小数）。
 *
 * 方向固定 `ROUND_FLOOR`（向 −∞）：加仓金额只舍不进（不超出可用余额 / 上限），提交串与 repo ntli 换算口径一致。
 * 6 位是协议精度不变量，故归 domain，不走展示四门（那是 2 位报价展示口径）。
 */
import BigNumber from "bignumber.js";

const USDC_WIRE_DECIMALS = 6;

export function floorToUsdcPrecision(value: BigNumber): BigNumber {
  return value.decimalPlaces(USDC_WIRE_DECIMALS, BigNumber.ROUND_FLOOR);
}
