// 自绘 stroke 图标（照 mockup docs/design-system/.../icons.jsx 的 path 1:1 移植），供屏内按钮复用——
// `TradeIcon` 即稿里的 `candles`，交易页头部看图键经 IconButton 的 renderIcon 逃生门用的也是它。
// 底部 tab 栏自 SIGLA-942（ADR-0157）起改由系统渲染，图标换成原生资源（`scripts/gen-tab-icons.mjs`），
// 不再走这里。
// Ionicons 与 SF Symbols 均无对标款（蜡烛，SIGLA-1692 核过 SF Symbols 4.2），故手搓 react-native-svg，沿用图表原语同一惯例（ADR-0040）。
// 选中态：颜色由调用点按 focused 传入；描边按 focused 加粗（1.9 vs 1.6），对齐设计稿。
import Svg, { Path, Rect } from "react-native-svg";

import { useThemeColors } from "../../../platform/theme/useThemeColors";

export interface NavIconProps {
  /** 由调用点按选中态传入；缺省回落当前主题的 text3。 */
  color?: string;
  size?: number;
  focused?: boolean;
}

// mockup 里 active sw=1.9 / inactive sw=1.6、size=23。
function stroke(focused?: boolean) {
  return focused ? 1.9 : 1.6;
}

function IconFrame({ size = 23, children }: { size?: number; children: React.ReactNode }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {children}
    </Svg>
  );
}

export function TradeIcon({ color, size, focused }: NavIconProps) {
  const colors = useThemeColors();
  const p = {
    stroke: color ?? colors.text3,
    strokeWidth: stroke(focused),
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
  };
  return (
    <IconFrame size={size}>
      <Path {...p} d="M7 4v4M7 14v6M17 4v6M17 16v4" />
      <Rect {...p} x="4.5" y="8" width="5" height="6" rx="1" />
      <Rect {...p} x="14.5" y="10" width="5" height="6" rx="1" />
    </IconFrame>
  );
}
