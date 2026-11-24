// sheet 顶栏：标题居中，左右各一个按钮位。
// 左位：onBack > cancel（取消 ✕）> 默认关闭 ✕。右位：done（确认 ✓）> right > rightIcon。
// iOS 26+ 按钮走系统玻璃圆；旧系统 / Android 同结构，换成实底圆形图标按钮。
// 在原生 sheet 内时顶栏发布到原生 header 槽（浮在内容之上），本位只留同高占位。
import { useLayoutEffect, type ReactNode } from "react";
import { Platform, Pressable, Text, View } from "react-native";

import { iosMetrics } from "../../../platform/theme/shape.generated.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import type { IconName } from "../../foundation/iconName.ts";
import { supportsLiquidGlass } from "../../foundation/liquidGlass.ts";
import { SHEET_HEADER_HEIGHT_PX } from "../../infra/sheet/nativeSheetMetrics.ts";
import { useSheetScope } from "../../infra/sheet/sheetScope.ts";
import { GlassIconButton } from "../../primitives/glass-icon-button/GlassIconButton.tsx";
import { Icon } from "../../primitives/icon/Icon.tsx";
import { BackButton } from "../back-button/BackButton.tsx";

export interface SheetHeaderAction {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string | undefined;
}

export interface SheetHeaderIconAction extends SheetHeaderAction {
  readonly icon: IconName;
}

interface SheetHeaderProps {
  readonly title: ReactNode;
  readonly titleView?: ReactNode;
  readonly titleTestID?: string | undefined;
  readonly right?: ReactNode;
  readonly rightIcon?: SheetHeaderIconAction;
  readonly onBack?: () => void;
  readonly cancel?: SheetHeaderAction;
  readonly done?: SheetHeaderAction;
  readonly doneDisabled?: boolean;
  readonly close?: boolean;
}

const SPACER_STYLE = { height: SHEET_HEADER_HEIGHT_PX } as const;

export function SheetHeader(props: SheetHeaderProps) {
  const publish = useSheetScope()?.publishHeader;
  useLayoutEffect(() => publish?.(<SheetHeaderBar {...props} />), [publish, props]);
  if (publish === undefined) return <SheetHeaderBar {...props} />;
  return <View style={SPACER_STYLE} />;
}

function SheetHeaderBar({
  title,
  titleView,
  titleTestID,
  right,
  rightIcon,
  onBack,
  cancel,
  done,
  doneDisabled = false,
  close = true,
}: SheetHeaderProps) {
  const sheet = useSheetScope();

  let leading: ReactNode = null;
  if (onBack !== undefined) leading = <BackButton testID="back-sheet-arrow" onPress={onBack} />;
  else if (cancel !== undefined)
    leading = (
      <BarButton
        icon="close"
        accessibilityLabel={cancel.label}
        onPress={cancel.onPress}
        testID={cancel.testID}
      />
    );
  else if (close)
    leading = (
      <BarButton
        icon="close"
        accessibilityLabel="关闭"
        onPress={() => sheet?.cancel()}
        testID="sheet-header-close"
      />
    );

  let trailing: ReactNode = null;
  if (done !== undefined)
    trailing = (
      <BarButton
        icon="checkmark"
        prominent
        accessibilityLabel={done.label}
        onPress={done.onPress}
        disabled={doneDisabled}
        testID={done.testID}
      />
    );
  else if (right != null) trailing = right;
  else if (rightIcon !== undefined)
    trailing = (
      <BarButton
        icon={rightIcon.icon}
        accessibilityLabel={rightIcon.label}
        onPress={rightIcon.onPress}
        testID={rightIcon.testID}
      />
    );

  return (
    <View className="h-[64px] flex-row items-center gap-[8px] px-4 pb-[8px] pt-[12px]">
      <View className="min-h-[44px] min-w-[44px] flex-1 flex-row items-center justify-start">
        {leading}
      </View>
      {titleView === undefined ? (
        <Text
          testID={titleTestID}
          accessibilityRole="header"
          numberOfLines={1}
          className="shrink text-center text-title font-semibold text-foreground"
        >
          {title}
        </Text>
      ) : (
        <View testID={titleTestID} className="min-w-0 shrink flex-row justify-center">
          {titleView}
        </View>
      )}
      <View className="min-h-[44px] min-w-[44px] flex-1 flex-row items-center justify-end">
        {trailing}
      </View>
    </View>
  );
}

const FALLBACK_SIZE = 36;
const FALLBACK_HIT_SLOP = (iosMetrics["hit-target"] - FALLBACK_SIZE) / 2;

function BarButton({
  icon,
  prominent = false,
  accessibilityLabel,
  onPress,
  disabled = false,
  testID,
}: {
  readonly icon: IconName;
  readonly prominent?: boolean;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly testID?: string | undefined;
}) {
  const colors = useThemeColors();
  if (supportsLiquidGlass(Platform))
    return (
      <GlassIconButton
        name={icon}
        variant={prominent ? "prominent" : "glass"}
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        disabled={disabled}
        testID={testID}
      />
    );
  const filled = prominent && !disabled;
  const iconColor = disabled
    ? colors.disabledText
    : prominent
      ? colors.primaryForeground
      : colors.foreground;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={disabled ? { disabled: true } : undefined}
      disabled={disabled}
      onPress={onPress}
      hitSlop={FALLBACK_HIT_SLOP}
      className={`h-[36px] w-[36px] items-center justify-center rounded-full ${filled ? "bg-primary active:opacity-80" : "bg-fill active:bg-fill-2"}`}
    >
      <Icon name={icon} size={18} color={iconColor} />
    </Pressable>
  );
}
