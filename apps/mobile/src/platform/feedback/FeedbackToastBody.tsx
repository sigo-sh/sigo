// 反馈 toast 的自定义 renderer（SIGLA-623）——底部浮层：elevated 层的不透明 `bg-card` + `rounded-card` +
// overlay 阴影（ADR-0195），图标与色按 severity 分档（沿用 colors.long / colors.short / colors.primary）。
//
// 🔒 无障碍是引库省不掉的：`sonner-native` 与 `react-native-toast-message` 的 `src` 对
// `accessibilityRole` / `accessibilityLiveRegion` 均零命中（SIGLA-621 实测），必须在门面这一层补。
// 参照 `screens/portfolio/AccountSummaryStatus.tsx:100-107` 的写法：error 用 assertive，其余 polite。
// 🔒 只准 `FeedbackToaster` import 本件（它经 `ui` 画图标；`feedback.tsx` 一引即成 ui ↔ feedback 环，SIGLA-1692）。
import { Text, View } from "react-native";

import { Icon, type IconName } from "../../ui";
import type { ThemePalette } from "../theme/palette";
import { ThemeScope } from "../theme/ThemeScope";
import { useThemeColors } from "../theme/useThemeColors";
import { useThemeElevation } from "../theme/useThemeElevation";
import type { FeedbackSeverity } from "./feedback";

interface FeedbackToastBodyProps {
  readonly message: string;
  readonly severity: FeedbackSeverity;
}

const SEVERITY_ICON: Record<FeedbackSeverity, IconName> = {
  success: "checkmark-circle-outline",
  error: "alert-circle-outline",
  warning: "warning-outline",
  info: "information-circle-outline",
};

const SEVERITY_COLOR: Record<FeedbackSeverity, keyof ThemePalette> = {
  success: "long",
  error: "short",
  warning: "primary",
  info: "primary",
};

export function FeedbackToastBody({ message, severity }: FeedbackToastBodyProps) {
  const colors = useThemeColors();
  const elevation = useThemeElevation();
  return (
    // 浮层压在任意内容上：面必须不透明，取 elevated 层的卡片面
    <ThemeScope level="elevated">
      <View
        accessibilityRole="alert"
        accessibilityLiveRegion={severity === "error" ? "assertive" : "polite"}
        className="flex-row items-center gap-2.5 rounded-card bg-card px-4 py-3.5"
        style={{ boxShadow: elevation.overlay }}
      >
        <Icon
          accessible={false}
          name={SEVERITY_ICON[severity]}
          size={18}
          color={colors[SEVERITY_COLOR[severity]]}
        />
        <Text className="text-foreground flex-1 text-body font-semibold">{message}</Text>
      </View>
    </ThemeScope>
  );
}
