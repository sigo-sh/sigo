import { useRef, type ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  Text,
  View,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from "react-native";
import Animated, { type SharedValue } from "react-native-reanimated";

import { useLineTabsIndicator } from "./useLineTabsIndicator";

type LineTabOption<Value extends string> = Value | { value: Value; label: string };

/**
 * 尺寸档：单一旋钮，避免 small/large 两个布尔能拼出非法组合。`lg` 字重照 screen-markets.jsx 的 800；字号按 ADR-0186
 * 映射落 `title`（旧 rem 类 lg 在 inlineRem = 14 下实际 15.75，从未是稿的 18）。
 * `kit` 照 ui.jsx `LineTabs`（uikit Tabs line 变体）：两态同 600 只差色、指示条 foreground 色——
 * 与 `md`（screen-trade.jsx 面板自绘 tab 的 700/500 + accent 条）是稿里两种不同的 tab，不合并。
 */
export type LineTabSize = "sm" | "md" | "kit" | "lg";

/** 每档的字号 + 字重 + 色（激活 / 未激活两态只差字重与色；激活色 = 中性 `--primary`，ADR-0203 决策 4）。 */
const SIZE_TEXT: Record<LineTabSize, { active: string; idle: string }> = {
  sm: {
    active: "text-label font-extrabold text-primary",
    idle: "text-label font-semibold text-text-3",
  },
  // md 照 screen-trade.jsx 等面板 tab 的 700·500，字号 `body`（14）。
  md: {
    active: "text-body font-bold text-primary",
    idle: "text-body font-medium text-text-3",
  },
  kit: {
    active: "text-body font-semibold text-primary",
    idle: "text-body font-semibold text-muted-foreground",
  },
  lg: {
    active: "text-title font-extrabold text-primary",
    idle: "text-title font-semibold text-text-3",
  },
};

/** 每档的 tab 间距（md 照稿 22、kit 照稿 20、lg 照稿 24）。 */
const SIZE_GAP: Record<LineTabSize, string> = {
  sm: "gap-5",
  md: "gap-[22px]",
  kit: "gap-5",
  lg: "gap-6",
};

/** 每档文字到下划线的距离（md 照稿 11、kit 照稿 10）。 */
const SIZE_PAD: Record<LineTabSize, string> = {
  sm: "pb-2.5",
  md: "pb-[11px]",
  kit: "pb-2.5",
  lg: "pb-2.5",
};

interface LineTabsProps<Value extends string> {
  options: readonly LineTabOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  /** 默认 `md`。 */
  size?: LineTabSize;
  scrollable?: boolean;
  showBorder?: boolean;
  testID?: string;
  right?: ReactNode;
  /**
   * 左右留屏幕边距（16pt，同 `GUTTER`）。与外包一层 padding 不同：底边线仍贯穿全宽，scrollable 时档位可滚到屏边、
   * 不在边距处被裁。
   */
  gutter?: boolean;
  /**
   * 分数 tab 位（`page + offset`）的外部驱动源，由 `SwipeTabs` 的 pager 每帧喂（SIGLA-604）。
   * 给了就由它接管指示条位移——横滑到一半指示条停在两个 tab 之间；不给则 LineTabs 自己平移。
   */
  position?: SharedValue<number>;
}

/** 触发器只有文字高：向上外扩触区（下方已有到下划线的 padding）。 */
const TRIGGER_HIT_SLOP = { top: 10 } as const;

/** `gutter` 的左右边距（pt）。走数值不走 `px-4`：自动滚选要按同一个数补偿，rem 类在 inlineRem = 14 下不是 16。 */
const GUTTER = 16;
const GUTTER_STYLE = { paddingHorizontal: GUTTER } as const;

function optionValue<Value extends string>(option: LineTabOption<Value>) {
  return typeof option === "string" ? option : option.value;
}

function optionLabel<Value extends string>(option: LineTabOption<Value>) {
  return typeof option === "string" ? option : option.label;
}

function LineTabTriggers<Value extends string>({
  options,
  value,
  onChange,
  size = "md",
  testID,
  onTriggerLayout,
}: LineTabsProps<Value> & {
  onTriggerLayout: (optionKey: string, event: LayoutChangeEvent) => void;
}) {
  return options.map((option) => {
    const optionKey = optionValue(option);
    const isSelected = optionKey === value;

    return (
      <Pressable
        key={optionKey}
        accessibilityRole="tab"
        accessibilityState={{ selected: isSelected }}
        testID={testID === undefined ? undefined : `${testID}-${optionKey}`}
        hitSlop={TRIGGER_HIT_SLOP}
        onPress={() => onChange(optionKey)}
        onLayout={(event) => onTriggerLayout(optionKey, event)}
        className={`items-start ${SIZE_PAD[size]}`}
      >
        <Text
          testID={
            testID === undefined
              ? undefined
              : isSelected
                ? `${testID}-checked-${optionKey}`
                : `${testID}-label-${optionKey}`
          }
          className={isSelected ? SIZE_TEXT[size].active : SIZE_TEXT[size].idle}
        >
          {optionLabel(option)}
        </Text>
      </Pressable>
    );
  });
}

export function LineTabs<Value extends string>(props: LineTabsProps<Value>) {
  const {
    options,
    scrollable = false,
    showBorder = true,
    right,
    size = "md",
    value,
    testID,
    position,
    gutter = false,
  } = props;
  const gap = SIZE_GAP[size];
  // 指示条挂在 triggers 的同级（不再住选中项内部），才能靠 translateX/width 平移；
  // scrollable 时它同在内容坐标系里，随内容一起滚，无需额外补偿。
  const scrollRef = useRef<ScrollViewInstance>(null);
  const { indicatorStyle, onScroll, onTriggerLayout, onViewportLayout } = useLineTabsIndicator(
    options.map(optionValue),
    value,
    scrollable,
    scrollRef,
    position,
    scrollable && gutter ? GUTTER : 0,
  );
  const indicatorNode = (
    <Animated.View
      testID={testID === undefined ? undefined : `${testID}-indicator-${value}`}
      className={`absolute ${showBorder ? "-bottom-px" : "bottom-0"} left-0 h-[2px] bg-primary ${size === "kit" ? "" : "rounded-full"}`}
      style={indicatorStyle}
    />
  );

  return (
    <View
      accessibilityRole="tablist"
      className={
        showBorder ? "flex-row items-center border-b border-hair" : "flex-row items-center"
      }
      style={gutter && !scrollable ? GUTTER_STYLE : undefined}
    >
      {scrollable ? (
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={onScroll}
          onLayout={onViewportLayout}
          className="flex-1"
          contentContainerStyle={gutter ? GUTTER_STYLE : undefined}
        >
          {/* 触发器与指示条同处一层无 padding 的行：边距挂外面的 contentContainer，两者参照原点一致。 */}
          <View className={`flex-row ${gap}`}>
            <LineTabTriggers {...props} onTriggerLayout={onTriggerLayout} />
            {indicatorNode}
          </View>
        </ScrollView>
      ) : (
        <View className={`flex-1 flex-row ${gap}`}>
          <LineTabTriggers {...props} onTriggerLayout={onTriggerLayout} />
          {indicatorNode}
        </View>
      )}
      {right}
    </View>
  );
}
