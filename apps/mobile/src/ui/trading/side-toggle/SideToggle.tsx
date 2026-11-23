// 自建原语 · 买卖方向切换器（SIGLA-485/472）—— 下单入口的**草稿**方向选择：
// 切它只改草稿 side，不打开确认、不签名、不提交。照 web `@sigla/widgets` BuySellToggle 的滑动 pill
// 动效对齐（SIGLA-828）：单个 pill 常驻 DOM/树，随选中态在两个格之间平移，颜色瞬切、位置渐移——
// web 端走 framer-motion spring（stiffness 400 / damping 35）；mobile 没有等价的物理弹簧 CSS 原语，
// 用 Reanimated 4 的 **CSS transitions**（ADR-0122 决策 3：点击触发的纯 state A→B，不开
// shared value / worklet）+ 一条模拟弹簧回弹手感的 easing 曲线（`motionEasings.sideToggle`）近似。
//
// 方向行：`surface` 轨、高 40、无内距、轨与 pill 同为胶囊（ADR-0203）。
//
// 不复用中性的 `Segmented`：它承载的是「看哪个面板」这类无害切换，选中态只有一层浅底。
// 交易方向必须带全 App 一致的涨跌语义色（`Button` 的 up/down 同源），否则 buy / sell 视觉等价。
//
// pill 位置走像素测量（各按钮 `onLayout` 量自己的 x/width），不用百分比 transform——本仓其余
// 滑动指示条（`LineTabs`）也是像素几何，百分比 translateX 在 RN 里无先例、跨版本支持不确定。
import { useState, type ReactNode } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import Animated from "react-native-reanimated";

import { hapticSelection } from "../../../platform/haptics/haptics";
import { motionDurations, motionEasings } from "../../foundation/motionTokens";
import { capsuleShape } from "../../foundation/radius";

type Side = "buy" | "sell";

// 实心填充 + on-fill 白字 ⇒ 走填充档（`long`/`short` 是文字色口径，用它会比设计稿深一档）。
const ACTIVE_BG: Record<Side, string> = { buy: "bg-long-fill", sell: "bg-short-fill" };
// 压色底的文字色与 `Button` 的 up / down 变体逐字一致：填充面前景走 `on-fill`（白字、不随主题变），
// 不借用 accent 面前景 / 画布前景——那对映射会让 buy / sell 一白一黑且两档互换（SIGLA-548 ②）。
const ACTIVE_TEXT: Record<Side, string> = { buy: "text-on-fill", sell: "text-on-fill" };
// 40pt 胶囊控件（ADR-0203 决策 5）：内层滑块与选项贴满外框（无内距 ⇒ 同圆角），圆角直接取 `TOGGLE_SHAPE.borderRadius`。
const TOGGLE_SHAPE = capsuleShape(40);

interface OptionLayout {
  readonly x: number;
  readonly width: number;
}

export function SideToggle({
  side,
  onChange,
  buyLabel,
  sellLabel,
  disabled = false,
  testID,
  buyTestID,
  sellTestID,
}: {
  side: Side;
  onChange: (side: Side) => void;
  buyLabel: ReactNode;
  sellLabel: ReactNode;
  /** 提交在途时锁住：否则切了方向，按钮会用新方向的配色写着上一笔的「提交中…」。 */
  disabled?: boolean;
  testID?: string;
  buyTestID?: string;
  sellTestID?: string;
}) {
  const [layouts, setLayouts] = useState<Record<Side, OptionLayout | null>>({
    buy: null,
    sell: null,
  });

  const onOptionLayout = (option: Side) => (event: LayoutChangeEvent) => {
    const { x, width } = event.nativeEvent.layout;
    setLayouts((previous) => {
      const measured = previous[option];
      if (measured !== null && measured.x === x && measured.width === width) return previous;
      return { ...previous, [option]: { x, width } };
    });
  };

  const activeLayout = layouts[side];

  return (
    <View
      testID={testID}
      accessibilityRole="radiogroup"
      className="relative flex-row overflow-hidden bg-card"
      style={TOGGLE_SHAPE}
    >
      {activeLayout !== null && (
        <Animated.View
          pointerEvents="none"
          className={`absolute ${ACTIVE_BG[side]}`}
          style={{
            borderRadius: TOGGLE_SHAPE.borderRadius,
            top: 0,
            bottom: 0,
            left: 0,
            width: activeLayout.width,
            transform: [{ translateX: activeLayout.x }],
            transitionProperty: "transform",
            transitionDuration: motionDurations.sideToggle,
            transitionTimingFunction: motionEasings.sideToggle,
          }}
        />
      )}
      {(["buy", "sell"] as const).map((option) => {
        const on = option === side;
        return (
          <Pressable
            key={option}
            testID={option === "buy" ? buyTestID : sellTestID}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled }}
            disabled={disabled}
            onLayout={onOptionLayout(option)}
            onPress={() => {
              // 只在真的换了方向时震：点已选中那一侧既无视觉变化也无草稿变化（SIGLA-641）。
              // 二选一控件按 Android 语义映射到 toggle —— buy=on / sell=off。
              if (!on) hapticSelection(option === "buy" ? "toggleOn" : "toggleOff");
              onChange(option);
            }}
            className="z-10 flex-1 items-center justify-center px-1.5"
            style={{ borderRadius: TOGGLE_SHAPE.borderRadius }}
          >
            <Text className={`text-body font-bold ${on ? ACTIVE_TEXT[option] : "text-text-3"}`}>
              {option === "buy" ? buyLabel : sellLabel}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
