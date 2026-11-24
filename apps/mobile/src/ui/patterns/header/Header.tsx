// 页头：标题 / titleView / 左右槽 / 副内容（tab / 搜索）。
// Herdbeat 目前没有原生导航栈（app 是单根视图），因此两端都用同一份 in-page JS 页头；
// 系统返回键与安全区由宿主屏负责。保留 Berth 的声明式 props，后续接导航栈时可只换实现。
import type { ReactNode } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import type { IconName } from "../../foundation/iconName.ts";
import { IconButton } from "../../primitives/icon-button/IconButton.tsx";

export interface HeaderBarIcon {
  readonly name: IconName;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
}

interface HeaderSearch {
  readonly placeholder: string;
  readonly onChangeText: (text: string) => void;
  readonly autoFocus?: boolean;
}

export interface HeaderProps {
  title?: string;
  titleView?: ReactNode;
  left?: ReactNode;
  /** Berth API 兼容字段；Herdbeat in-page 页头没有系统玻璃底，忽略。 */
  leftGlass?: boolean;
  right?: ReactNode;
  rightLabel?: string;
  onRightLabelPress?: () => void;
  rightIcons?: readonly HeaderBarIcon[];
  sub?: ReactNode;
  border?: boolean;
  large?: boolean;
  search?: HeaderSearch;
}

export function Header({
  title,
  titleView,
  left,
  right,
  rightLabel,
  onRightLabelPress,
  rightIcons,
  sub,
  border = true,
  large = false,
  search,
}: HeaderProps) {
  const colors = useThemeColors();
  const fallbackRight =
    right ??
    (rightLabel === undefined ? undefined : (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={rightLabel}
        onPress={onRightLabelPress}
        className="h-[44px] justify-center px-4"
      >
        <Text className="text-title font-semibold leading-[21px] text-foreground">
          {rightLabel}
        </Text>
      </Pressable>
    )) ??
    (rightIcons === undefined || rightIcons.length === 0 ? undefined : (
      <>
        {rightIcons.map((item) => (
          <IconButton
            key={item.accessibilityLabel}
            name={item.name}
            size={44}
            tone="strong"
            accessibilityLabel={item.accessibilityLabel}
            onPress={item.onPress}
          />
        ))}
      </>
    ));

  return (
    <View className={border ? "border-b border-hair" : ""}>
      <View className="min-h-[54px] flex-row items-center gap-2 px-4">
        <View className="min-w-[44px] flex-row items-center justify-start">{left}</View>
        <View className="min-w-0 flex-1 items-center">
          {titleView === undefined ? (
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              className={
                large
                  ? "text-headline font-bold text-foreground"
                  : "text-title-lg font-semibold text-foreground"
              }
            >
              {title ?? ""}
            </Text>
          ) : (
            titleView
          )}
        </View>
        <View className="min-w-[44px] flex-row items-center justify-end">{fallbackRight}</View>
      </View>
      {search !== undefined && (
        <View className="px-4 pb-3">
          <TextInput
            accessibilityLabel={search.placeholder}
            placeholder={search.placeholder}
            placeholderTextColor={colors.mutedForeground}
            autoFocus={search.autoFocus}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={search.onChangeText}
            className="h-11 rounded-xl border border-input-well-edge bg-fill-2 px-3 text-body text-foreground"
          />
        </View>
      )}
      {sub !== undefined && sub !== null && <View className="px-[18px] pb-3">{sub}</View>}
    </View>
  );
}
