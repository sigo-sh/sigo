// 「搜索输入框」的唯一实现。与盒式输入框同构：外框度量 / 槽位编排在这里一份，输入本体是 `Input`。
//
// 为什么搜索框是另一个原语而不是盒式件的一档：盒式件的浮动 label 会占住输入位，
// 与「左放大镜 + 即时过滤」的搜索语义打架。
//
// 契约上比盒式件更窄：
//   - `placeholder` 同时充当读屏可访问名（搜索框无可见 label），调用方不必写第二遍文案；
//   - 清除 × 由本件自己接到 `onChangeText("")`，不开 `onClear` 槽；
//   - `autoCorrect` / `accessibilityRole="search"` 内部钉死。
import type { ReactNode } from "react";
import { Pressable, View, type TextInputProps } from "react-native";

import { iosMetrics } from "../../../platform/theme/shape.generated.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { capsuleShape } from "../../foundation/radius.ts";
import { Icon } from "../../primitives/icon/Icon.tsx";
import { Input } from "../../primitives/input/Input.tsx";

// 44pt 搜索框：胶囊，高度与圆角同源。
const SEARCH_BOX_SHAPE = capsuleShape(iosMetrics["search-field"]);

export interface SearchFieldProps {
  value: string;
  onChangeText: (text: string) => void;
  /** 提示语；同时充当读屏可访问名。 */
  placeholder: string;
  /** 容器透传（flex 分配 / 外边距）。 */
  className?: string;
  /** 输入本体的 testID。 */
  testID?: string;
  /** 清除键的 testID。 */
  clearTestID?: string;
  /** 默认 none。 */
  autoCapitalize?: TextInputProps["autoCapitalize"];
  returnKeyType?: TextInputProps["returnKeyType"];
  onSubmitEditing?: () => void;
  /** 框内最右的附件；出不出由调用方裁决，本件只负责摆位。 */
  trailing?: ReactNode;
  /** 挂载即聚焦弹键盘；常驻在列表头的搜索框别开。 */
  autoFocus?: boolean;
}

export function SearchField({
  value,
  onChangeText,
  placeholder,
  className,
  testID,
  clearTestID,
  autoCapitalize = "none",
  returnKeyType,
  onSubmitEditing,
  trailing,
  autoFocus,
}: SearchFieldProps) {
  const colors = useThemeColors();

  // gap 与内距恒定：清除键出现只该占掉输入的宽度，不该让放大镜与文字横向跳。
  const box = ["flex-row items-center gap-[9px] bg-fill-regular px-[13px]", className]
    .filter(Boolean)
    .join(" ");

  return (
    <View className={box} style={SEARCH_BOX_SHAPE}>
      <Icon accessible={false} name="search" size={17} color={colors.fgSubtle} />
      <Input
        {...(testID === undefined ? {} : { testID })}
        accessibilityRole="search"
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        {...(returnKeyType === undefined ? {} : { returnKeyType })}
        {...(onSubmitEditing === undefined ? {} : { onSubmitEditing })}
        {...(autoFocus === true ? { autoFocus } : {})}
        className="min-w-0 flex-1 p-0 text-title text-fg"
      />
      {value.length > 0 && (
        <Pressable
          {...(clearTestID === undefined ? {} : { testID: clearTestID })}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          hitSlop={8}
          onPress={() => onChangeText("")}
        >
          <Icon accessible={false} name="close" size={15} color={colors.fgSubtle} />
        </Pressable>
      )}
      {trailing}
    </View>
  );
}
