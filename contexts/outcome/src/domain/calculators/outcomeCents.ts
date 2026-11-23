/**
 * outcome 价（0~1 概率）的美分展示串。换算走 kernel `unitPriceToCents`，这里只管出串。
 * decimals：选项按钮随稿取整，Mid / 均价留 1 位看得出滑动。
 */
import { formatPercent, unitPriceToCents, withThousands } from "@sigla/shared-kernel";

/** 美分数值 canonical 串（不带 ¢，输入框 placeholder 用）；价缺失或非数字 → undefined。 */
export function outcomeCentsValue(
  price: string | null | undefined,
  decimals: 0 | 1,
): string | undefined {
  if (price === null || price === undefined || price === "") return undefined;
  const cents = unitPriceToCents(price);
  return cents === undefined ? undefined : formatPercent(cents, decimals);
}

/** `54.0¢`；价缺失 → `—`。 */
export function formatOutcomeCents(price: string | null | undefined, decimals: 0 | 1): string {
  const cents = outcomeCentsValue(price, decimals);
  return cents === undefined ? "—" : `${withThousands(cents)}¢`;
}

/** 价格框键入清洗：只留数字与一个小数点（精度由失焦的协议量化门收口）。 */
export function sanitizeCentsInput(raw: string): string {
  const digits = raw.replace(/[^0-9.]/g, "");
  const firstDot = digits.indexOf(".");
  return firstDot === -1
    ? digits
    : `${digits.slice(0, firstDot + 1)}${digits.slice(firstDot + 1).replace(/\./g, "")}`;
}
