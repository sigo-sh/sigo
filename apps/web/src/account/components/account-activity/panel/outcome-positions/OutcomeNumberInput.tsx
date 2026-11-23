/**
 * OutcomeNumberInput —— 住在 `InputGroup` 井里的数字输入（outcome 表单的 40px 大字井，jojo 稿 09-29）。
 * 清洗 / 多字符插入整块闸复用 `@sigla/uikit/lib/number-input`（与 `NumberField` 同一套编辑规则）；
 * 失焦纠正交调用方的 `onBlur`（价格要先从 ¢ 换回概率再对齐 tick）。
 */
import type { ComponentProps, JSX } from "react";

import {
  isEditAcceptable,
  readInsertionHint,
  sanitizeNumberInput,
} from "@sigla/uikit/lib/number-input";
import { InputGroupInput } from "@sigla/uikit/ui/input-group";

export interface OutcomeNumberInputProps extends Omit<
  ComponentProps<typeof InputGroupInput>,
  "value" | "onChange" | "type" | "inputMode"
> {
  readonly value: string;
  readonly onValueChange: (next: string) => void;
  /**
   * `false` = 按键层拦小数点（整数字段，如 outcome 份额 szDecimals=0，SIGLA-1386）：键入 `.` 被吞，
   * `19.9` 逐键得 `199`（对齐官方）；粘贴含 `.` 的整块按 uikit 既有规则整块拒收（最保守，不截断成 `19`）。默认 `true`。
   */
  readonly allowDecimal?: boolean;
}

export function OutcomeNumberInput({
  value,
  onValueChange,
  allowDecimal = true,
  ...props
}: OutcomeNumberInputProps): JSX.Element {
  return (
    <InputGroupInput
      {...props}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={value}
      onChange={(event) => {
        // 整块拒收 = 不回调，受控值不变（SIGLA-1096）。
        const rules = { allowDecimal };
        if (
          !isEditAcceptable(value, event.target.value, rules, readInsertionHint(event.nativeEvent))
        ) {
          return;
        }
        onValueChange(sanitizeNumberInput(event.target.value, rules));
      }}
    />
  );
}
