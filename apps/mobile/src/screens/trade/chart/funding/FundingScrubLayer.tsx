// 资金费图专用的 scrub 视觉件（SIGLA-635）：序列读数（文案跟手换、**色随正负换**）。
//
// 共享的那几件（只读动画文字 / 十字线 / 交点 / 时间戳）与手势 hook 已收敛进 `ui/ChartScrubLayer`
// 与 `ui/useChartScrubGesture`（SIGLA-682）；本件留在屏内是因为「色随符号」要吃 `fundingScrubReadings`
// 给的符号表，参数化到共享层只会硬塞。
//
// 只吃「命中索引 + 渲染期备好的表」，自己不算业务、不做格式化：索引由 UI 线程的命中测试写进
// SharedValue，文案与符号由 `fundingScrubReadings` 备好。
import { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { ScrubReadout, scrubValueAt } from "../../../../ui";
import type { FundingScrubSeries } from "./fundingScrubReadings";

/**
 * 序列读数：文案跟着手指换，**色也跟着符号换**。
 *
 * 🔒 色不能留在 `className` 里：文案在 UI 线程直写，涨跌色若还由渲染期的 className 决定，就会出现
 * 「读数是负值、颜色还是上一次渲染的绿」。符号判据由 `fundingScrubReadings` 给（与零轴同侧）。
 */
export function FundingScrubReadout({
  index,
  series,
  fallback,
  isFallbackNegative,
  className,
  testID,
}: {
  readonly index: SharedValue<number>;
  readonly series: FundingScrubSeries;
  /** 未 scrub 时显示的文案（= 末值）。 */
  readonly fallback: string;
  readonly isFallbackNegative: boolean;
  readonly className?: string;
  readonly testID?: string;
}) {
  const colors = useThemeColors();
  // 先解构再进 worklet：worklet 闭包按**成员表达式的根标识符**捕获，写 `colors.short` 会把整个
  // 主题对象快照进去（同 `ui/ChartScrubLayer` 记下的那条坑）。
  const { long, short } = colors;
  const { texts, isNegative } = series;
  const animatedStyle = useAnimatedStyle(() => ({
    color: (scrubValueAt(isNegative, index.value) ?? isFallbackNegative) ? short : long,
  }));

  return (
    <ScrubReadout
      index={index}
      values={texts}
      fallback={fallback}
      className={className}
      style={animatedStyle}
      testID={testID}
    />
  );
}
