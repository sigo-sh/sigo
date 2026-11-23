// 自建原语 · 胶囊 tab（SIGLA-1603）—— 填充式选中：选中档垫 fill-2 胶囊、未选中档无底只留灰字。
// 一行互斥选项共用：子视图切换（tab 语义）与参数档位（radio 语义，如图表周期 / 时间框）。
// 有轨道底的分段选择走 Segmented，下划线导航走 LineTabs，带涨跌色的买卖方向走 SideToggle。
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { verticalHitSlop } from "../../foundation/hitTarget";
import { Icon } from "../icon/Icon";

type PillTabOption<Value extends string> =
  | Value
  | {
      readonly value: Value;
      readonly label: string;
      /** 可见文案不宜直接念时（如 `1H` 念成「1 H」）另给读屏名；缺省读可见文案。 */
      readonly accessibilityLabel?: string;
      /** 文案前的小图标 / 字符（如群频道的 # / 锁 / 喇叭）；调用方按 13–14 号画、取 `text-3` 色。 */
      readonly leading?: ReactNode;
      /** 文案后的「有新内容」小圆点（`--info`，不计数）；读屏名由调用方在 `accessibilityLabel` 里带上。 */
      readonly dot?: boolean;
    };

/**
 * `fill`（默认）= 选中档垫 fill-2、未选中无底灰字；`solid` = 每档都有底的实心胶囊，未选中 fill-2 底前景字、
 * 选中前景色底反色字（群频道栏，照 `mobile-group` 稿，SIGLA-2330）。
 */
export type PillTabsVariant = "fill" | "solid";

/** `sm` = label 字号（子视图切换 / 卡内时间框）· `md` = body 字号（图表周期条）。 */
export type PillTabsSize = "sm" | "md";

/**
 * a11y 语义：`tab` = 切换下方内容（容器 tablist，状态 selected）；
 * `radio` = 选一个参数值（容器 radiogroup，状态 checked）。
 */
export type PillTabsRole = "tab" | "radio";

/**
 * 末尾的「更多」档：点开二级选单（调用方自己开 sheet），不是一个可直接选中的值。
 * 当前值落在二级选单里时，它就地显示该档并带选中态——否则用户看不出当前选的是哪档。
 */
export interface PillTabsOverflow {
  /** 当前值不在二级选单里时的文案（如 More）。 */
  readonly label: string;
  /** 读屏名（如 More intervals）；选中档名走 accessibilityValue 另念。 */
  readonly accessibilityLabel: string;
  readonly selected?: {
    readonly value: string;
    readonly label: string;
    readonly accessibilityLabel?: string;
  };
  readonly onPress: () => void;
}

interface PillTabsProps<Value extends string> {
  readonly options: readonly PillTabOption<Value>[];
  /** 可以不落在 `options` 里（如值在 `overflow` 的二级选单中）——此时没有档位高亮。 */
  readonly value: string;
  readonly onChange: (value: Value) => void;
  /** 默认 `tab`。 */
  readonly accessibilityRole?: PillTabsRole;
  /** 默认 `fill`。 */
  readonly variant?: PillTabsVariant;
  /** 默认 `sm`。 */
  readonly size?: PillTabsSize;
  /** 等分整行（每档 flex-1、文字居中）；默认贴内容宽。 */
  readonly fill?: boolean;
  /** 档位放不下时横滚（与 `fill` 互斥：横滚就没有「整行」可分）。 */
  readonly scrollable?: boolean;
  /** 文案走等宽数字体（周期 / 时间框这类数字档）。 */
  readonly mono?: boolean;
  readonly overflow?: PillTabsOverflow;
  /**
   * 逐档测试锚点前缀：每档挂 `${testID}-${value}`，选中档文字另挂 `${testID}-checked-${value}`，
   * `overflow` 挂 `${testID}-overflow`（选中时文字同挂 `-checked-${selected.value}`）。
   */
  readonly testID?: string;
  /** 只收布局类（外边距 / flex / 宽度），不得覆盖颜色、字号、圆角、内边距。 */
  readonly className?: string;
}

// 胶囊（ADR-0203 决策 5）；约 27–29 高，上下补到 44 命中区
const PILL_HIT_SLOP = verticalHitSlop(27);

const SIZE_PAD: Record<PillTabsSize, string> = {
  sm: "px-3 py-1.5",
  md: "px-2.5 py-1.5",
};

const SIZE_TEXT: Record<PillTabsSize, string> = {
  sm: "text-label",
  md: "text-body",
};

const CONTAINER_ROLE: Record<PillTabsRole, "tablist" | "radiogroup"> = {
  tab: "tablist",
  radio: "radiogroup",
};

function optionValue<Value extends string>(option: PillTabOption<Value>): Value {
  return typeof option === "string" ? option : option.value;
}

function optionLabel<Value extends string>(option: PillTabOption<Value>): string {
  return typeof option === "string" ? option : option.label;
}

function optionLeading<Value extends string>(option: PillTabOption<Value>): ReactNode {
  return typeof option === "string" ? null : (option.leading ?? null);
}

function optionDot<Value extends string>(option: PillTabOption<Value>): boolean {
  return typeof option !== "string" && option.dot === true;
}

function optionAccessibilityLabel<Value extends string>(
  option: PillTabOption<Value>,
): string | undefined {
  return typeof option === "string" ? undefined : option.accessibilityLabel;
}

function labelClass(
  size: PillTabsSize,
  mono: boolean,
  on: boolean,
  variant: PillTabsVariant,
): string {
  const solid = variant === "solid";
  const weight = mono
    ? on
      ? "font-mono-bold"
      : "font-mono-medium"
    : on
      ? solid
        ? "font-semibold"
        : "font-bold"
      : "font-medium";
  const color = solid
    ? on
      ? "text-background"
      : "text-foreground"
    : on
      ? "text-foreground"
      : "text-text-3";
  return `${SIZE_TEXT[size]} ${weight} ${color}`;
}

function pillClass(
  size: PillTabsSize,
  fill: boolean,
  on: boolean,
  variant: PillTabsVariant,
): string {
  const shape = fill ? "min-w-0 flex-1 items-center" : "items-center";
  // solid：稿 32 高、左右 12、图标与字间距 5（SIGLA-2330）
  if (variant === "solid")
    return `h-8 flex-row justify-center gap-1 rounded-full px-3 ${shape} ${on ? "bg-foreground" : "bg-fill-2"}`;
  return `flex-row justify-center gap-0.5 rounded-full ${SIZE_PAD[size]} ${shape} ${on ? "bg-fill-2" : ""}`;
}

function anchor(testID: string | undefined, suffix: string): string | undefined {
  return testID === undefined ? undefined : `${testID}-${suffix}`;
}

function OverflowPill({
  overflow,
  size,
  mono,
  variant,
  testID,
}: {
  overflow: PillTabsOverflow;
  size: PillTabsSize;
  mono: boolean;
  variant: PillTabsVariant;
  testID: string | undefined;
}) {
  const colors = useThemeColors();
  const { selected } = overflow;
  const on = selected !== undefined;
  return (
    <Pressable
      testID={anchor(testID, "overflow")}
      accessibilityRole="button"
      accessibilityLabel={overflow.accessibilityLabel}
      accessibilityValue={
        selected === undefined ? undefined : { text: selected.accessibilityLabel ?? selected.label }
      }
      onPress={overflow.onPress}
      hitSlop={PILL_HIT_SLOP}
      className={pillClass(size, false, on, variant)}
    >
      <Text
        testID={selected === undefined ? undefined : anchor(testID, `checked-${selected.value}`)}
        className={labelClass(size, mono, on, variant)}
      >
        {selected === undefined ? overflow.label : selected.label}
      </Text>
      <Icon
        name="chevron-down"
        size={13}
        color={
          variant === "solid"
            ? on
              ? colors.background
              : colors.foreground
            : on
              ? colors.foreground
              : colors.text3
        }
      />
    </Pressable>
  );
}

export function PillTabs<Value extends string>({
  options,
  value,
  onChange,
  accessibilityRole = "tab",
  variant = "fill",
  size = "sm",
  fill = false,
  scrollable = false,
  mono = false,
  overflow,
  testID,
  className,
}: PillTabsProps<Value>) {
  const pills = (
    <>
      {options.map((option) => {
        const key = optionValue(option);
        const on = key === value;
        return (
          <Pressable
            key={key}
            testID={anchor(testID, key)}
            accessibilityRole={accessibilityRole}
            accessibilityLabel={optionAccessibilityLabel(option)}
            accessibilityState={accessibilityRole === "tab" ? { selected: on } : { checked: on }}
            onPress={() => onChange(key)}
            hitSlop={PILL_HIT_SLOP}
            className={pillClass(size, fill, on, variant)}
          >
            {optionLeading(option)}
            <Text
              testID={on ? anchor(testID, `checked-${key}`) : undefined}
              className={labelClass(size, mono, on, variant)}
            >
              {optionLabel(option)}
            </Text>
            {optionDot(option) && (
              <View
                testID={anchor(testID, `dot-${key}`)}
                className="ml-0.5 size-1.5 rounded-full bg-info"
              />
            )}
          </Pressable>
        );
      })}
      {overflow === undefined ? null : (
        <OverflowPill
          overflow={overflow}
          size={size}
          mono={mono}
          variant={variant}
          testID={testID}
        />
      )}
    </>
  );

  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole={CONTAINER_ROLE[accessibilityRole]}
        className={className}
        contentContainerClassName="flex-row items-center gap-1"
      >
        {pills}
      </ScrollView>
    );
  }
  return (
    <View
      accessibilityRole={CONTAINER_ROLE[accessibilityRole]}
      className={`flex-row items-center gap-1 ${className ?? ""}`}
    >
      {pills}
    </View>
  );
}
