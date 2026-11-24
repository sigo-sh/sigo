// 转圈的唯一出处；颜色只按 tone 取主题色，调用点不传色值。
import { ActivityIndicator } from "react-native";

import type { ThemePalette } from "../../../platform/theme/palette.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";

export type SpinnerTone = "accent" | "neutral";

const TONE_COLOR: Record<SpinnerTone, keyof ThemePalette> = {
  accent: "primary",
  neutral: "mutedForeground",
};

interface SpinnerProps {
  readonly tone?: SpinnerTone;
  readonly testID?: string;
  /** 读屏名称；不传时转圈不进 a11y 树。 */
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

/** 填充面上的转圈：只给 ui 内部（Button 按 variant 推导），不进公开入口。 */
export function OnFillSpinner({ foreground }: { readonly foreground: keyof ThemePalette }) {
  return <ThemedSpinner color={foreground} />;
}

function ThemedSpinner({
  color,
  testID,
  accessibilityLabel,
}: {
  readonly color: keyof ThemePalette;
  readonly testID?: string | undefined;
  readonly accessibilityLabel?: string | undefined;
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
