// 多行盒式输入 —— 「输入框」的第四件：`Field` 是定高单行盒，装不下几百字的说明文字。
// 本件同 `Field` 的 label / a11y 契约：`label` 必填（静态在框上方，多行框里浮动 label 会压住首行），
// 读屏名默认取它；输入本体仍是 `Input`。
// 给了 `maxLength` 就在框下右侧显示「已用 / 上限」。
//
// 🔴 `min-h` 必须挂在 `Input` 上，不能只垫外层 View：RN `TextInput` 默认按内容高布局，
// 空内容时只有 placeholder 一行可点，外层垫高的空白区点不到 focus。
import { Text, View } from "react-native";

import { Input } from "../../primitives/input/Input";

export interface TextareaFieldProps {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  /** 可见 label（框上方），默认充当读屏可访问名。 */
  readonly label: string;
  readonly placeholder?: string;
  /** native 层吞超长按键；同时显示字数计。 */
  readonly maxLength?: number;
  /** 仅在读屏可读名 ≠ 可见 label 时传。 */
  readonly accessibilityLabel?: string;
  /** 输入本体的 testID。 */
  readonly testID?: string;
  /** 布局类（外边距 / flex）。 */
  readonly className?: string;
  /** `box`（默认）= label 在框上方 + fill 底；`grouped` = HIG 分组卡。 */
  readonly variant?: "box" | "grouped";
  /** 分组注释（只 `grouped`）：卡片下方一段灰字。 */
  readonly footer?: string;
}

export function TextareaField({
  value,
  onChangeText,
  label,
  placeholder,
  maxLength,
  accessibilityLabel,
  testID,
  className,
  variant = "box",
  footer,
}: TextareaFieldProps) {
  const input = (
    <Input
      {...(testID === undefined ? {} : { testID })}
      accessibilityLabel={accessibilityLabel ?? label}
      {...(placeholder === undefined ? {} : { placeholder })}
      {...(maxLength === undefined ? {} : { maxLength })}
      value={value}
      onChangeText={onChangeText}
      multiline
      textAlignVertical="top"
      // 可点区跟视觉灰盒同高
      className={
        variant === "grouped"
          ? "min-h-[110px] max-h-48 text-body text-foreground"
          : "min-h-28 max-h-48 text-body text-foreground"
      }
    />
  );
  if (variant === "grouped")
    return (
      <View {...(className === undefined ? {} : { className })}>
        <Text className="mb-[7px] px-4 text-label font-semibold uppercase tracking-wide text-text-3">
          {label}
        </Text>
        <View className="rounded-card bg-card px-[14px] pb-[8px] pt-[12px]">
          {input}
          {maxLength !== undefined && (
            <Text className="self-end text-caption text-text-3">
              {`${value.length} / ${maxLength}`}
            </Text>
          )}
        </View>
        {footer !== undefined && (
          <Text className="mt-[7px] px-4 text-label text-text-3">
            {footer}
          </Text>
        )}
      </View>
    );
  return (
    <View className={className === undefined ? "gap-1.5" : `gap-1.5 ${className}`}>
      <Text className="text-label text-muted-foreground">{label}</Text>
      <View className="rounded-card bg-fill-2 px-3.5 py-3">{input}</View>
      {maxLength !== undefined && (
        <Text className="self-end text-caption text-muted-foreground">
          {`${value.length} / ${maxLength}`}
        </Text>
      )}
    </View>
  );
}
