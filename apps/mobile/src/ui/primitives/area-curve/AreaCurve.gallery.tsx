import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { AreaCurve } from "./AreaCurve";

const VALUES = [10, 12, 11, 14, 13, 17, 16, 19, 18, 22, 21, 24];

function Up() {
  const colors = useThemeColors();
  return <AreaCurve values={VALUES} color={colors.long} />;
}

function Down() {
  const colors = useThemeColors();
  return <AreaCurve values={[...VALUES].reverse()} color={colors.short} height={64} />;
}

export const story = defineStory({
  components: ["AreaCurve"],
  summary:
    "带渐变面积的轻量曲线（账户权益 / vault 业绩），自适应宽。行内迷你走势用 Sparkline，K 线走 TradingView。",
  cases: [
    { label: "long", Demo: Up },
    { label: "short · height 64", Demo: Down },
  ],
});
