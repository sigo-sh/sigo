/**
 * pUSD 的单位归一（**全 context 唯一一处**）。见 CONTEXT.md §pUSD。
 *
 * pUSD = Polymarket 的结算抵押品，ERC-20 / **6 decimals** / 1:1 backed by USDC.e
 * （[concepts/pusd](https://docs.polymarket.com/concepts/pusd.md)，实测 `decimals()` = 6）。
 *
 * **为什么单拎一个模块**：链上原始单位 → human 单位这一步有**两个**入口——账户普查
 * （`PredictionAccount`）和单地址余额（`usePusdBalance`）。各写各的意味着**精度常量有两份**，
 * 而它们一旦漂开，两处的余额会差 10^n 倍且**都不会报错**——只是数字不一样。金融算术不留这种缝。
 * 提现要的**反向**换算（human → 基础单位）也落在这里，同一个理由。
 *
 * React-free（domain 层铁律）。
 */
import BigNumber from "bignumber.js";

import { safeBN, safeBNNullable, type NumericInput } from "@sigla/shared-kernel";

/** pUSD 固定 6 位精度。 */
export const PUSD_DECIMALS = 6;

/** 链上原始整数单位（6 位定点）→ human 单位 BigNumber。 */
export function pusdUnitsToBalance(units: NumericInput): BigNumber {
  return safeBN(units).shiftedBy(-PUSD_DECIMALS);
}

/**
 * 用户输入框的第一道闸：**只留数字与一个小数点，且小数不超过 6 位**。
 *
 * 住 domain 而不是壳，理由与 `PUSD_DECIMALS` 同一条：「pUSD 有几位小数」只该有一个答案。
 * 壳里手写一个 `.slice(0, 6)` 就是把精度常量复制成了第二份。
 *
 * ⚠️ 它是**输入卫生**不是校验——空串 / 纯 `"."` 原样放行（用户正在打字），合法性由
 * `withdrawalDraft` 判、金额换算由 `toPusdBaseUnits` 兜底。
 */
export function sanitizePusdInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const [head = "", ...rest] = cleaned.split(".");
  if (rest.length === 0) return head;
  // 多余的小数点直接吞掉（`1.2.3` → `1.23`），而不是拒绝整次输入。
  return `${head}.${rest.join("").slice(0, PUSD_DECIMALS)}`;
}

/**
 * human 单位 → 链上原始整数单位（`bigint`，转账要的那个）。`pusdUnitsToBalance` 的逆向。
 *
 * 🔴 **全程 BigNumber → 字符串 → `BigInt`，中间不碰 `Number`**：`Number` 只有 53 位有效位，
 * 一个 12,689,119.11 pUSD 的账户全额提现是 12689119110000 基础单位——离双精度整数上限不远，
 * 而**失败模式是「转的钱和填的数不一样」且不报错**。
 *
 * 🔴 **超出 6 位的小数一律 `ROUND_DOWN`**（不是四舍五入）：多转出去的那一份是用户的钱，
 * 而截断的最坏后果只是少转 0.000001。UI 侧本就限 6 位，这里是**第二道**闸——它防的是
 * 「Max 按钮填进一个 7 位小数的余额」这种绕过输入框的路径。
 *
 * ⚠️ **无法解析 / 负数一律抛**（用户输入路径的最后一道防线）：这里刻意用 `safeBNNullable` 而不是
 * `safeBN`——后者把 `"abc"` **吞成 0**，于是一笔本该报错的提现会变成「转 0 出去」，全程零报错。
 * 读路径把不可解析当 0 是对的（少显示一个数字），**写路径把它当 0 是拿用户的钱赌**。
 */
export function toPusdBaseUnits(amount: NumericInput): bigint {
  const parsed = safeBNNullable(amount);
  if (parsed === null) throw new RangeError(`Not a valid pUSD amount: ${String(amount)}`);
  const units = parsed.shiftedBy(PUSD_DECIMALS).integerValue(BigNumber.ROUND_DOWN);
  if (!units.isFinite() || units.isNegative()) {
    throw new RangeError(`Not a valid pUSD amount: ${String(amount)}`);
  }
  // `toFixed(0)` 而非 `toString()`：后者对大数会给科学计数法（`1e+21`），`BigInt` 直接拒。
  return BigInt(units.toFixed(0));
}
