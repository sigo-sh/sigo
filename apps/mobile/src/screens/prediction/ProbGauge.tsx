// 概率半环（照设计稿 pred-core.jsx `ProbGauge` 1:1 移植到 react-native-svg）——列表卡与详情头共用，
// 故住区块根（两个面都消费，`no-sibling-face-import` 要求共享件上提到最近共同祖先）。
//
// 手搓 SVG 而非引图表库：沿用 mobile 图表原语的既定惯例（ADR-0040）。
// 几何是布局 px（非金融值），概率入参已由 domain 算好，本组件只画。
import { Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { ratioToPercent } from "@sigla/shared-kernel";

import { useThemeColors } from "../../platform/theme/useThemeColors";

interface ProbGaugeProps {
  /** 隐含概率 ∈ 0..1（domain 已算好；越界由本组件钳制）。 */
  chance: number;
  /** 环下方的小字（`chance` / `Up` …）——文案由调用方按语境给（Lingui 归壳）。 */
  label: string;
  size?: number;
  /**
   * `updown` = Up/Down 盘的两分色（≥50% 绿、否则红，无中间档）；
   * 缺省 = Yes/No 盘三档（≥50% 绿 / ≥25% 橙 / 否则红）。照稿。
   */
  tone?: "updown";
}

export function ProbGauge({ chance, label, size = 54, tone }: ProbGaugeProps) {
  const colors = useThemeColors();
  const p = Math.max(0, Math.min(1, Number.isFinite(chance) ? chance : 0));
  const strokeWidth = Math.max(3.5, size * 0.072);
  const r = (size - strokeWidth) / 2;
  const c = size / 2;
  const height = Math.round(size * 0.72);
  // Yes/No 家族（默认 tone）是二元结果，恒定不随冷暖轴翻转；updown 是真实价格方向，跟随冷暖轴
  // （ADR-0139 §10 / SIGLA-804）。
  const arcColor =
    tone === "updown"
      ? p >= 0.5
        ? colors.long
        : colors.short
      : p >= 0.5
        ? colors.outcomeYes
        : p >= 0.25
          ? colors.warning
          : colors.outcomeNo;
  const d = `M ${c - r} ${c} A ${r} ${r} 0 0 1 ${c + r} ${c}`;
  const arcLength = Math.PI * r;

  return (
    <View style={{ width: size, height }} className="shrink-0">
      <Svg width={size} height={height} viewBox={`0 0 ${size} ${height}`}>
        <Path
          d={d}
          fill="none"
          stroke={colors.fill2}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
        {/* 极小值不画弧（圆头笔帽会把 0.2% 画成肉眼可见的一段，读成「有一点点」是误导）。 */}
        {p > 0.004 ? (
          <Path
            d={d}
            fill="none"
            stroke={arcColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            // react-native-svg 不支持 `pathLength`（稿用它把弧长归一到 100 直接吃百分比），
            // 故自己算：半圆弧长 = πr，dash 段 = 该比例的弧长、gap 取整段确保只画一段。
            strokeDasharray={`${arcLength * p} ${arcLength}`}
          />
        ) : null}
      </Svg>
      <View
        className="absolute left-0 right-0 items-center"
        style={{ top: size * 0.235 }}
        pointerEvents="none"
      >
        <Text
          className="font-bold text-foreground"
          style={{ fontSize: size * 0.28, lineHeight: size * 0.3 }}
        >
          {ratioToPercent(p).decimalPlaces(0).toString()}%
        </Text>
        <Text
          className="font-medium text-text-3"
          style={{ fontSize: Math.max(8.5, size * 0.15), lineHeight: Math.max(10, size * 0.18) }}
          numberOfLines={1}
        >
          {label}
        </Text>
      </View>
    </View>
  );
}
