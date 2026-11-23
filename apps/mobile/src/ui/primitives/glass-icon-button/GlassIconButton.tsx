// 原语 · 系统字形玻璃圆按钮（SIGLA-1696 / ADR-0203 决策 3 / 7）：iOS 26+ 专用，走 `@expo/ui` 的 SwiftUI
// `Button` + SF Symbol + `glass` / `glassProminent` 样式——字形、玻璃材质、按压态与无障碍回退全部归系统。
// 🔒 只用于控件与导航层（决策 7）；调用方先用 `supportsLiquidGlass(Platform)` 判，iOS < 26 / Android 走各自的
// JS 件（BackButton / SheetHeader 即此接法）。
//
// `prominent` 的填充用中性 primary（决策 4：主操作不用品牌青填充），字形取 primaryForeground 保对比。
//
// 几何对齐系统栏按钮（SIGLA-1724，iOS 27.0 模拟器像素量）：系统导航栏 / sheet 栏的玻璃圆视觉 44×44，
// 字形 = 17pt medium + `imageScale(.large)`。`controlSize("large")` 画出约 47，偏大一圈；改走自定义 label：
// 默认档 glass circle 给 label 四周各留 7，label 定框 30 ⇒ 玻璃 44，字形面积与系统栏按钮逐像素一致。
// 字形固定 17pt 不随 Dynamic Type 放大——与系统栏按钮同口径（栏按钮走长按 Large Content Viewer）。
import type { ComponentProps } from "react";
import { Image, Button as SwiftButton } from "@expo/ui/swift-ui";
import {
  accessibilityIdentifier,
  buttonBorderShape,
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  imageScale,
  accessibilityLabel as swiftAccessibilityLabel,
  disabled as swiftDisabled,
  tint,
} from "@expo/ui/swift-ui/modifiers";

import { iosMetrics } from "../../../platform/theme/shape.generated";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";

type SFSymbol = NonNullable<ComponentProps<typeof Image>["systemName"]>;

/** label 定框边长：默认档 glass circle 四周各留 7 ⇒ 玻璃视觉 44（系统栏按钮实测值）。 */
const GLASS_LABEL_PAD = 7;
const LABEL_FRAME = iosMetrics["bar-button"] - 2 * GLASS_LABEL_PAD;
/** 系统栏按钮的 SF Symbol 点数（iOS 27 实测）。是字形点数、不是文字字号，不走 typeRamp 阶梯。 */
const BAR_SYMBOL_POINT_SIZE = 17;

interface GlassIconButtonProps {
  readonly symbol: SFSymbol;
  /** 读屏名（自定义 label 只有字形，读屏名走 accessibilityLabel）。 */
  readonly accessibilityLabel: string;
  readonly onPress?: () => void;
  /** `glass` = 常规玻璃圆；`prominent` = 主操作（如 sheet 的 Done）。 */
  readonly variant?: "glass" | "prominent";
  readonly disabled?: boolean;
  readonly testID?: string;
}

export function GlassIconButton({
  symbol,
  accessibilityLabel,
  onPress,
  variant = "glass",
  disabled = false,
  testID,
}: GlassIconButtonProps) {
  const colors = useThemeColors();
  // 置灰的 prominent 退回常规玻璃：系统把「中性深填充 + 反色字形」整体调淡，浅色下是一坨灰盘、字形近乎隐形；
  // 退成与 ✕ 同材质的玻璃圆（字形由系统按 disabled 调淡），可用时再翻成深色填充，状态翻转本身就是提示。
  const prominent = variant === "prominent" && !disabled;
  // testID 只挂在 SwiftUI Button 的原生 identifier 上，不挂 Host：两处都挂时 a11y 树里同一 id 出现两个可点节点
  // （外层 HostingView + 内层 Button），按 id 点击的自动化（agent-device / Maestro）判歧义不派发，表现为「✕ 点了没反应」
  // （SIGLA-2372）。可点的是 Button，id 归它。
  return (
    <SwiftUIHost matchContents>
      <SwiftButton
        onPress={onPress}
        modifiers={[
          buttonStyle(prominent ? "glassProminent" : "glass"),
          buttonBorderShape("circle"),
          ...(prominent ? [tint(colors.primary)] : []),
          foregroundStyle(prominent ? colors.primaryForeground : colors.foreground),
          swiftDisabled(disabled),
          swiftAccessibilityLabel(accessibilityLabel),
          ...(testID === undefined ? [] : [accessibilityIdentifier(testID)]),
        ]}
      >
        <Image
          systemName={symbol}
          modifiers={[
            font({ size: BAR_SYMBOL_POINT_SIZE, weight: "medium" }),
            imageScale("large"),
            frame({ width: LABEL_FRAME, height: LABEL_FRAME }),
          ]}
        />
      </SwiftButton>
    </SwiftUIHost>
  );
}
