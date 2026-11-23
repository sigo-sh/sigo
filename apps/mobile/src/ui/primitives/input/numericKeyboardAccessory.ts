// iOS 数字键盘（number-pad / decimal-pad / phone-pad / numeric）没有 return 键，也没有任何
// 「点空白收键盘」的通道（SIGLA-790）。RN 自带的补救是 `inputAccessoryViewButtonLabel`：非空时
// Fabric 会给这几种键盘挂一条内建的「完成」条，点它只 `endEditing`（blur + onSubmitEditing），
// 不碰 value——既有的 onBlur 量化门（`market.roundToValidTick`）照常跑。
// 🔴 别只设 `returnKeyType="done"`：那条路走 RN 内部 `returnKeyTypeToString`，出硬编码英文，不随
// App 语言（详见 `node_modules/react-native/React/Fabric/Mounting/ComponentViews/TextInput/
// RCTTextInputComponentView.mm:660-705`）。
import type { TextInputProps } from "react-native";
import { useLingui } from "@lingui/react/macro";

const NUMBER_PAD_KEYBOARD_TYPES = new Set<TextInputProps["keyboardType"]>([
  "numeric",
  "number-pad",
  "decimal-pad",
  "phone-pad",
  "numbers-and-punctuation",
]);

const NUMBER_PAD_INPUT_MODES = new Set<TextInputProps["inputMode"]>(["decimal", "numeric"]);

/** 命中数字键盘时返回「完成」文案，否则 `undefined`（非数字输入不出条，行为零变化）。 */
export function useNumericDoneLabel(
  inputMode?: TextInputProps["inputMode"],
  keyboardType?: TextInputProps["keyboardType"],
): string | undefined {
  const { t } = useLingui();
  const isNumberPad =
    NUMBER_PAD_INPUT_MODES.has(inputMode) || NUMBER_PAD_KEYBOARD_TYPES.has(keyboardType);
  return isNumberPad ? t`Done` : undefined;
}
