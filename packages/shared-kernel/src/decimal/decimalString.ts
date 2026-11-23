import { z } from "zod";

import { safeBN } from "../money/Money";

// 金融 / 花费数值在库里与 JSON 载荷里一律是十进制字符串（铁律 3 + SIGLA-1648 §0）。
// 只收规范十进制：无指数、无前导 +、无多余前导 0——`BigNumber("1e3")` 能解析，但存进去的
// 字符串要能被 HL / 人 / 逐字比对，故在入口就挡掉非规范写法（也顺带挡掉 NaN）。
export const DECIMAL_PATTERN = /^-?(0|[1-9]\d*)(\.\d+)?$/;

export const DecimalStringSchema = z
  .string()
  .regex(DECIMAL_PATTERN, { message: "must be a plain decimal string" });

/** 严格大于 0 的十进制字符串。 */
export const PositiveDecimalSchema = DecimalStringSchema.refine((value) => safeBN(value).gt(0), {
  message: "must be > 0",
});

/** 下界恒开（> `gt`），上界按 `lt`（开）或 `lte`（闭）给。 */
type DecimalBounds =
  { readonly gt: string; readonly lt: string } | { readonly gt: string; readonly lte: string };

export function decimalInRange(bounds: DecimalBounds) {
  const upper = "lt" in bounds ? `${bounds.lt})` : `${bounds.lte}]`;
  return DecimalStringSchema.refine(
    (value) => {
      const n = safeBN(value);
      if (!n.gt(bounds.gt)) return false;
      return "lt" in bounds ? n.lt(bounds.lt) : n.lte(bounds.lte);
    },
    { message: `must be in (${bounds.gt}, ${upper}` },
  );
}
