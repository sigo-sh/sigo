// 部署页的两张柱状图（SIGLA-1884，稿 `mobile-deployment` 的 Performance 区）：每笔盈亏分布（每桶一根，桶在 0 两侧分色、柱顶
// 标笔数）与每日盈亏（以 0 为轴上下分色）。手搓 react-native-svg（ADR-0120 第一轴），viewBox 拉伸到容器宽，不量宽。
import { Text, View } from "react-native";
import Svg, { Line, Rect } from "react-native-svg";

import type { DailyPnl, PnlBucket } from "@sigla/strategy";

import { useThemeColors } from "../../../platform/theme/useThemeColors";

/** 每根柱占一格 10，柱宽 7。 */
const SLOT = 10;
const BAR = 7;
const HIST_HEIGHT = 60;
const DAILY_HEIGHT = 80;
/** 再小的日盈亏也画出一条细线，能看出那天有数。 */
const MIN_BAR = 0.8;

/** 十进制串 → 画图用的数（渲染几何，非金融算术；同 `toSeries`）。 */
const toNumber = (value: string) => Number(value);

export function PnlHistogram({
  buckets,
  accessibilityLabel,
}: {
  readonly buckets: readonly PnlBucket[];
  readonly accessibilityLabel: string;
}) {
  const colors = useThemeColors();
  const max = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const width = buckets.length * SLOT;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <View className="flex-row">
        {buckets.map((bucket) => (
          <Text key={bucket.from} className="flex-1 text-center font-mono text-caption text-text-3">
            {bucket.count}
          </Text>
        ))}
      </View>
      <Svg
        width="100%"
        height={HIST_HEIGHT}
        viewBox={`0 0 ${width} ${HIST_HEIGHT}`}
        preserveAspectRatio="none"
        accessible={false}
      >
        {buckets.map((bucket, index) => {
          const height = (bucket.count / max) * (HIST_HEIGHT - 8);
          return bucket.count === 0 ? null : (
            <Rect
              key={bucket.from}
              x={index * SLOT + (SLOT - BAR) / 2}
              y={HIST_HEIGHT - 1 - height}
              width={BAR}
              height={height}
              fill={toNumber(bucket.to) <= 0 ? colors.short : colors.long}
            />
          );
        })}
        <Line
          x1={0}
          x2={width}
          y1={HIST_HEIGHT - 0.5}
          y2={HIST_HEIGHT - 0.5}
          stroke={colors.hair}
        />
      </Svg>
    </View>
  );
}

export function DailyBars({
  days,
  accessibilityLabel,
}: {
  readonly days: readonly DailyPnl[];
  readonly accessibilityLabel: string;
}) {
  const colors = useThemeColors();
  const values = days.map((day) => toNumber(day.pnl));
  const max = Math.max(...values.map(Math.abs)) || 1;
  const width = Math.max(1, days.length) * SLOT;
  const axis = DAILY_HEIGHT / 2;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <Svg
        width="100%"
        height={DAILY_HEIGHT}
        viewBox={`0 0 ${width} ${DAILY_HEIGHT}`}
        preserveAspectRatio="none"
        accessible={false}
      >
        <Line x1={0} x2={width} y1={axis} y2={axis} stroke={colors.hair} />
        {values.map((value, index) => {
          const height = Math.max((Math.abs(value) / max) * (axis - 3), MIN_BAR);
          return (
            <Rect
              key={days[index]?.day ?? index}
              x={index * SLOT + (SLOT - BAR) / 2}
              y={value >= 0 ? axis - height : axis}
              width={BAR}
              height={height}
              fill={value >= 0 ? colors.long : colors.short}
            />
          );
        })}
      </Svg>
    </View>
  );
}
