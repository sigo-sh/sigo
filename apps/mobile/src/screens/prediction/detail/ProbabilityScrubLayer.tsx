// 概率图专用的 scrub 视觉件（SIGLA-634）：每线读数 chip（贴该线的 y、同索引多线已避让、贴右边缘翻边）。
//
// 共享的那几件（只读动画文字 / 十字线 / 交点 / 时间戳）已收敛进 `ui/ChartScrubLayer`（SIGLA-682）；
// 本件留在屏内是因为「多线避让 + 翻边」参数化到共享层只会硬塞出一个两边都别扭的万能件。
//
// 只吃「命中索引 + 渲染期备好的表」，自己不算业务、不做格式化：索引由 UI 线程的命中测试写进
// SharedValue（`ui/useChartScrubGesture`），文案由 `probabilityScrubReadings` 备好。
import { Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { ScrubReadout, scrubValueAt, type ScrubTrack } from "../../../ui";

/** chip 与十字线的水平间距；贴右边缘时翻到线的左侧。 */
const CHIP_GAP = 6;
const CHIP_HALF_HEIGHT = 9;

/** 每线读数 chip：色条 + 线名 + 读数，贴该线的 y（同索引多线已避让），贴右边缘时翻到线左侧。 */
export function ScrubChip({
  track,
  ys,
  label,
  chances,
  color,
  plotWidth,
}: {
  readonly track: ScrubTrack;
  /** 该线在各锚点索引上的 chip y（已避让）。 */
  readonly ys: readonly number[];
  readonly label: string;
  readonly chances: readonly string[];
  readonly color: string;
  readonly plotWidth: number;
}) {
  const colors = useThemeColors();
  // 🔴 必须先解构再进 worklet：worklet 闭包按**成员表达式的根标识符**捕获，写 `track.index.value`
  // 捕获的是整个 `track` 对象（同 `PercentSlider` 记下的那条序列化坑）。
  const { index, points } = track;
  const chipWidth = useSharedValue(0);
  const animatedStyle = useAnimatedStyle(() => {
    const point = scrubValueAt(points, index.value);
    const y = scrubValueAt(ys, index.value);
    if (point === undefined || y === undefined) {
      return { opacity: 0, transform: [{ translateX: 0 }, { translateY: 0 }] };
    }
    const flip = point.x + CHIP_GAP + chipWidth.value > plotWidth;
    return {
      opacity: 1,
      transform: [
        { translateX: flip ? point.x - CHIP_GAP - chipWidth.value : point.x + CHIP_GAP },
        { translateY: y - CHIP_HALF_HEIGHT },
      ],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      className="absolute left-0 top-0 flex-row items-center gap-1 rounded-xs border px-1 py-0.5"
      style={[{ backgroundColor: colors.card, borderColor: colors.border }, animatedStyle]}
      onLayout={(event) => {
        chipWidth.value = event.nativeEvent.layout.width;
      }}
    >
      <View style={{ width: 2.5, height: 11, backgroundColor: color }} />
      <Text numberOfLines={1} className="max-w-[96px] text-caption text-foreground">
        {label}
      </Text>
      <ScrubReadout
        index={index}
        values={chances}
        fallback=""
        className="w-[26px] text-caption font-bold tabular-nums text-foreground"
      />
    </Animated.View>
  );
}
