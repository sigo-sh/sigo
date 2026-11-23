// 自建原语 · 转圈（SIGLA-1594，ADR-0185 决策 4）—— 全仓转圈的单一出处，业务代码不再写裸 `ActivityIndicator`。
// 颜色只按 `tone` 取主题色（`useThemeColors`，跟 light / dark、配色偏好与 Gallery 的局部 `ThemeScope` 走），
// 调用点不传色值：此前约 10 处没设色的转圈落回系统灰，light / dark 下忽隐忽现。
// 尺寸固定 RN `small` 档（20pt）——全仓唯一在用的一档；真要大号再加 `size` 枚举，别开数值口子。
import { ActivityIndicator } from "react-native";

import type { ThemePalette } from "../../../platform/theme/palette";
import { useThemeColors } from "../../../platform/theme/useThemeColors";

/**
 * 画布上的转圈两档：`accent`（默认，页 / 区块 / sheet 的加载态）· `neutral`（次要的在途提示，取次要文字色）。
 * `accent` 沿用 `Tag` 的同名 tone（ADR-0185 的语义色集合没有「强调」一档）。
 * 按钮里的转圈不在这里选色：给 `Button` / `HoldButton` 传 `loading`，颜色按 `variant` 推导。
 */
export type SpinnerTone = "accent" | "neutral";

const TONE_COLOR: Record<SpinnerTone, keyof ThemePalette> = {
  accent: "primary",
  neutral: "mutedForeground",
};

interface SpinnerProps {
  readonly tone?: SpinnerTone;
  readonly testID?: string;
  /** 读屏名称；不传时转圈不进 a11y 树（宿主按钮 / 区块自己有文字或 busy 态）。 */
  readonly accessibilityLabel?: string;
}

export function Spinner({ tone = "accent", testID, accessibilityLabel }: SpinnerProps) {
  return (
    <ThemedSpinner
      color={TONE_COLOR[tone]}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
    />
  );
}

/**
 * 填充面上的转圈：颜色 = 宿主填充面的前景 token。🔒 只给 `ui/` 内部（`Button` 按 `variant`、`CardButton` 按 `tone` 推导）用，
 * **不进 `ui/index.ts`**——ui 之外深 import 是 lint error，调用点因此选不了按钮内转圈色。
 */
export function OnFillSpinner({ foreground }: { readonly foreground: keyof ThemePalette }) {
  return <ThemedSpinner color={foreground} />;
}

function ThemedSpinner({
  color,
  testID,
  accessibilityLabel,
}: {
  readonly color: keyof ThemePalette;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
}) {
  const colors = useThemeColors();
  return (
    <ActivityIndicator
      testID={testID}
      color={colors[color]}
      accessible={accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
    />
  );
}
