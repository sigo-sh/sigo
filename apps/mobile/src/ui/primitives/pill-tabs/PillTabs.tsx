// 胶囊 tab：填充式选中（选中档垫 `fill-2`，未选中只留灰字）。
// 子视图切换用 `tab` 语义，参数档位用 `radio` 语义；有轨道底走 Segmented，下划线走 LineTabs。
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { verticalHitSlop } from "../../foundation/hitTarget.ts";
import { Icon } from "../icon/Icon.tsx";

type PillTabOption<Value extends string> =
  | Value
  | {
      readonly value: Value;
      readonly label: string;
      readonly accessibilityLabel?: string;
      readonly leading?: ReactNode;
      readonly dot?: boolean;
    };

export type PillTabsVariant = "fill" | "solid";
export type PillTabsSize = "sm" | "md";
export type PillTabsRole = "tab" | "radio";

export interface PillTabsOverflow {
  readonly label: string;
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
  /** 可落在 options 外（如值在 overflow 二级选单里），此时没有档位高亮。 */
  readonly value: string;
  readonly onChange: (value: Value) => void;
  readonly accessibilityRole?: PillTabsRole;
  readonly variant?: PillTabsVariant;
  readonly size?: PillTabsSize;
  readonly fill?: boolean;
  readonly scrollable?: boolean;
  readonly mono?: boolean;
  readonly overflow?: PillTabsOverflow;
  readonly testID?: string;
  readonly className?: string;
}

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
                className="ml-0.5 h-1.5 w-1.5 rounded-full bg-accent"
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
        className={className ?? ""}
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
