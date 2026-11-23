// sheet 顶栏：全仓唯一形态 = iOS 导航栏（标题居中，左右各一个按钮位）。
// 左位：`onBack`（回上一段，占住后不再画关闭）> `cancel`（表单取消 ✕）> 默认关闭 ✕。
// 右位：`done`（确认 ✓）> `right`（自定义动作）> `rightIcon`（图标动作）。右侧不放关闭。
// 中位：文字 `title`，或身份 / 选择器类的 `titleView`（币种详情 sheet 的币种块，SIGLA-2082）。
// 两侧 `flex-1` 等分、各至少 44 宽，一侧缺席时标题也不偏。iOS 26+ 按钮走系统玻璃圆；
// iOS < 26 / Android 同结构，换成实底圆形图标按钮（只换材质，不换结构）。
// 在原生 sheet 内：顶栏发布到原生 `header` 槽（浮在内容之上，iOS 26 内容滚到它底下渐隐），本位只留同高占位；
// 紧跟的滚动区用 `SheetScrollView underHeader` 伸进顶栏底下。不在 sheet 内（Gallery 平铺）就地渲染。
// 历史：SIGLA-1678 表单导航栏形态、SIGLA-1696 iOS 26 字形、SIGLA-1742 标题行默认 ✕——两套形态在此合一。
import { useLayoutEffect, type ReactNode } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { iosMetrics } from "../../../platform/theme/shape.generated";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { ICON_SF_SYMBOLS, type IconName } from "../../foundation/iconName";
import { supportsLiquidGlass } from "../../foundation/liquidGlass";
import { SHEET_HEADER_HEIGHT_PX } from "../../infra/sheet/nativeSheetMetrics";
import { useSheetScope } from "../../infra/sheet/sheetScope";
import { GlassIconButton } from "../../primitives/glass-icon-button/GlassIconButton";
import { Icon } from "../../primitives/icon/Icon";
import { BackButton } from "../back-button/BackButton";

/** 顶栏两侧的动作（取消 / 确认）。按钮只画字形，`label` 作读屏名。 */
export interface SheetHeaderAction {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
}

/** 顶栏右位的图标动作（如收藏星）：与 ✕ / ✓ 同一套栏按钮外观，`label` 作读屏名。 */
export interface SheetHeaderIconAction extends SheetHeaderAction {
  readonly icon: IconName;
}

interface SheetHeaderProps {
  readonly title: ReactNode;
  /**
   * 自定义标题视图（替代文字标题，居中摆放）：只放身份 / 选择器一类静态件（币种块），随行情跳动的数字别放——
   * 在原生 sheet 里每变一次就重发一次顶栏。给了它 `title` 不再显示。
   */
  readonly titleView?: ReactNode;
  readonly titleTestID?: string;
  /** 右位自定义动作（如 Reset）。不替代左侧关闭。 */
  readonly right?: ReactNode;
  /** 右位图标动作（栏按钮外观）。让位给 `done` / `right`。不替代左侧关闭。 */
  readonly rightIcon?: SheetHeaderIconAction;
  /** 多段 sheet 的「回上一段」箭头，占左位。占住后不再画关闭。 */
  readonly onBack?: () => void;
  /** 表单取消（放弃修改），左位 ✕。给了就不再画默认关闭。 */
  readonly cancel?: SheetHeaderAction;
  /** 表单确认，右位 ✓（主操作填充）。不替代左侧关闭。 */
  readonly done?: SheetHeaderAction;
  /** 确认置灰不可点（必填未满）。 */
  readonly doneDisabled?: boolean;
  /**
   * 左位默认关闭 ✕，默认开。`false` 关掉——提交进行中不让取消时用。
   * `onBack` / `cancel` 占住左位时本来就不画。
   */
  readonly close?: boolean;
}

const SPACER_STYLE = { height: SHEET_HEADER_HEIGHT_PX } as const;

export function SheetHeader(props: SheetHeaderProps) {
  const publish = useSheetScope()?.publishHeader;
  // 与原生 header 槽（外部系统）同步：layout 阶段发布，赶在首帧绘制前；props 变即重发，换段 / 卸载撤销自己那一份。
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
  const { t } = useLingui();
  // ✕ 关闭所在的原生 sheet（ADR-0233）：取消本 sheet 的请求。不在 sheet 内（Gallery 平铺预览）按下无事可做。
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
        accessibilityLabel={t({ message: "Close", context: "dialog-action" })}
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
  // `right={maybe}` 传入 undefined 时不算占了右槽。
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
    <View className="h-[64px] flex-row items-center gap-[8px] px-gutter pb-[8px] pt-[12px]">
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

/** 降级实底圆的边长：36 视觉 + hitSlop 补足 44 触达面。 */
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
  readonly testID?: string;
}) {
  const colors = useThemeColors();
  if (supportsLiquidGlass(Platform))
    return (
      <GlassIconButton
        symbol={ICON_SF_SYMBOLS[icon]}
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
