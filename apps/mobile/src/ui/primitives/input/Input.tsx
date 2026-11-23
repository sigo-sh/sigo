// 自建原语 · 文本输入本体（SIGLA-639；sheet 内外同一件）。
//
// 全仓只有这一个输入本体，调用点不用关心自己在不在 sheet 里：
//   原生 sheet 内（ADR-0233 `<Sheet>`）→ 键盘避让归原生 sheet（`SheetScrollView` 登记的 scrollable）；
//   sheet 外 → 避让由 `FormScrollView`（keyboard-controller）在滚动容器层算滚动量。
// 输入本体两处都不需要注册任何东西。
//
// 契约相对裸 `TextInput` 只收紧两处，都是靠自觉就会漂的：
//   1. `placeholderTextColor` 不开放 —— 从主题单点取，消费点不准再手写一遍。
//   2. `accessibilityLabel` 必填 —— 本仓的输入框多半只有一个外框、没有可见 label，缺了读屏只念得到
//      当前值。这正是 ADR-0121 决策 2 判据 2 判 `react-native-reusables` 的 `input` 出局的那条
//      （它只是薄样式包装，不带 a11y）。
import type { Ref } from "react";
import { TextInput, type TextInputInstance, type TextInputProps } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { useNumericDoneLabel } from "./numericKeyboardAccessory";

export interface InputProps extends Omit<
  TextInputProps,
  "accessibilityLabel" | "placeholderTextColor"
> {
  /** 必填：框通常不带可见 label，缺它读屏只念得到当前值。 */
  readonly accessibilityLabel: string;
  /** 接到原生 TextInput，供表单在提交拦截时程序化 focus。 */
  readonly inputRef?: Ref<TextInputInstance>;
}

export function Input({ accessibilityLabel, inputRef, ...rest }: InputProps) {
  const colors = useThemeColors();
  const doneLabel = useNumericDoneLabel(rest.inputMode, rest.keyboardType);
  return (
    <TextInput
      ref={inputRef}
      accessibilityLabel={accessibilityLabel}
      placeholderTextColor={colors.text3}
      // 光标与选区走 `--primary`（中性），不把品牌青铺进输入控件。
      selectionColor={colors.primary}
      {...(doneLabel === undefined ? {} : { inputAccessoryViewButtonLabel: doneLabel })}
      {...rest}
    />
  );
}
