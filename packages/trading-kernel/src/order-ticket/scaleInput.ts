import BigNumber from "bignumber.js";

/** Scale 子单数上限（perps / spot 共用）：与官方前端输入期封顶一致，且单次签名 100 腿已足够大。 */
export const SCALE_MAX_ORDERS = 100;
/** Size Skew 上限（末/首大小比）：官方前端输入期封顶 100。 */
export const SCALE_MAX_SIZE_SKEW = 100;
/** Size Skew 小数位上限：官方前端最多 2 位。 */
export const SCALE_SIZE_SKEW_DECIMALS = 2;

/**
 * Total Orders 输入接纳：空串是中间态；其余只收 1..{@link SCALE_MAX_ORDERS} 的无前导零整数
 * （拒收 `0` / `05` / 超上限 / 非数字）。判的是字符串，逐键输入 `1000` 在第 4 键被拒。
 */
export function acceptsScaleTotalOrdersInput(value: string): boolean {
  if (value === "") return true;
  return /^[1-9]\d{0,2}$/.test(value) && Number(value) <= SCALE_MAX_ORDERS;
}

/**
 * Size Skew 输入接纳：空串 / `.` / `1.` 是中间态；其余收最多 {@link SCALE_SIZE_SKEW_DECIMALS}
 * 位小数且 ≤ {@link SCALE_MAX_SIZE_SKEW} 的非负数（非法值不进 draft，不照搬官方失焦后补 `100.00`）。
 */
export function acceptsScaleSizeSkewInput(value: string): boolean {
  if (value === "" || value === ".") return true;
  if (!/^\d+\.?\d{0,2}$|^\.\d{1,2}$/.test(value)) return false;
  return new BigNumber(value).lte(SCALE_MAX_SIZE_SKEW);
}
