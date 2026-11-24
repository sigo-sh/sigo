// 文本输入本体（Herdbeat 版 Berth `Input`）—— 全仓唯一的裸 TextInput 封装。
//
// 契约相对裸 `TextInput` 只收紧两处：
//   1. `placeholderTextColor` 不开放：从主题单点取，消费点不准再手写一遍。
//   2. `accessibilityLabel` 必填：输入框多半只有一个外框、没有可见 label，缺了读屏只念得到当前值。
// 键盘避让归容器层（`FormScrollView`），输入本体不注册任何东西。
import type { Ref } from "react";
import {
  TextInput,
  type TextInputInstance,
  type TextInputProps,
} from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { numericDoneLabel } from "./numericKeyboardAccessory";

export interface InputProps
  extends Omit<TextInputProps, "accessibilityLabel" | "placeholderTextColor"> {
  /** 必填：框通常不带可见 label，缺它读屏只念得到当前值。 */
  readonly accessibilityLabel: string;
  /** 接到原生 TextInput，供表单在提交拦截时程序化 focus。 */
  readonly inputRef?: Ref<TextInputInstance>;
}

export function Input({ accessibilityLabel, inputRef, ...rest }: InputProps) {
  const colors = useThemeColors();
  const doneLabel = numericDoneLabel(rest.inputMode, rest.keyboardType);
  return (
    <TextInput
      ref={inputRef}
      accessibilityLabel={accessibilityLabel}
      placeholderTextColor={colors.text3}
      // 光标与选区走 `--primary`（中性），不把品牌色铺进输入控件。
      selectionColor={colors.primary}
      {...(doneLabel === undefined
        ? {}
        : { inputAccessoryViewButtonLabel: doneLabel })}
      {...rest}
    />
  );
}
