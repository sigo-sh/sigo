// 票据数字框「键入期闸」的**通用底座**——价格（`priceTickQuantizer`）与数量（`sizeLotGate`）
// 共用这一份，两者只在「什么算合法」上分叉，闸的形状完全同构。
//
// 闸分两档，缺一不可：
//   ① native 同步档 `maxLengthForAppend` —— 算出 RN `TextInput` 的 `maxLength`，超长按键在
//      native 层就被吞。这是唯一能做到「零渲染」的层：RN 受控框里 native 先本地提交按键，JS
//      拒绝后 `value` prop 没变，只能靠 `TextInput.js` 的 `lastNativeText !== props.value`
//      回写把字符抹掉——设备实测该跳**肉眼可见 ~167ms**（SIGLA-807）。
//   ② JS 兜底档 —— 各自的 `accepts*Input`，罩粘贴 / 中间插入这类绕开长度上限的路径。
import { safeBN } from "@sigla/shared-kernel";
import { diffInsertedChunk, isEditAcceptable } from "@sigla/uikit/lib/number-input";

/** 字符级清洗：票据数字框的唯一一份（换代前价格 / 数量各消费点各抄了一遍）。 */
export const onlyDecimal = (value: string) => value.replace(/[^0-9.]/g, "");

/**
 * 多字符插入整块闸（SIGLA-1116，与 web 同源 `isEditAcceptable`，SIGLA-1096）：RN `TextInput` 没有
 * paste 事件，粘贴 / 听写 / 文本替换和单键同走 `onChangeText`，只能从新旧值 diff 出插入块。
 * 块里夹杂非数字字符 ⇒ 整次编辑拒收（调用方保持原值），不剥字符提取数字。单字符键入恒放行，
 * 交各档逐键清洗（`e` 被吃掉 ⇒ `1e3` → `13`）。`integerOnly` 档额外不收小数点。
 */
export function acceptsRawEdit(
  previous: string,
  raw: string,
  {
    integerOnly = false,
    allowNegative = false,
  }: { readonly integerOnly?: boolean; readonly allowNegative?: boolean } = {},
): boolean {
  if (!isEditAcceptable(previous, raw, { allowNegative })) return false;
  if (!integerOnly) return true;
  // 整数档：多字符块里出现小数点即非法（共享规则放行 `1.5`，本档不收）。
  const chunk = diffInsertedChunk(previous, raw);
  return chunk.length <= 1 || !chunk.includes(".");
}

/** 空值 / 单独小数点是可继续编辑的中间态，任何闸都不该拦。 */
export function isEditableIntermediate(value: string): boolean {
  return value === "" || value === ".";
}

const DECIMAL_DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

/**
 * native 档闸：**末尾再追加任意数字是否还能得到一个「合法且真的不同」的值**。能 ⇒ 不设限
 * （`undefined`），继续交给 JS 档兜底；不能 ⇒ 把长度钉死在当前值上。
 *
 * 🔴 「真的不同」这半句不能省：`2692.6` 追加 `0` 得 `2692.60`，数值上是同一个数，合法性判据
 * 当然放行——只看合法性会让闸在**每一个**已满位的值上失效，等于白加。
 *
 * 只挡「已到位数上限还想加一位」这条主路径，不去猜「整数位换小数位」这类改写：HL 价格是
 * 5 sig figs ∧ 小数位上限取更严，加整数位本就要求先减小数位，用户无论如何得先删。
 *
 * 中间态不设限——长度 0 会把框锁死。
 */
export function maxLengthForAppend(
  value: string,
  accepts: (candidate: string) => boolean,
): number | undefined {
  if (isEditableIntermediate(value)) return undefined;
  const current = safeBN(value);
  const canGrow = DECIMAL_DIGITS.some((digit) => {
    const grown = `${value}${digit}`;
    return accepts(grown) && !safeBN(grown).isEqualTo(current);
  });
  return canGrow ? undefined : value.length;
}
