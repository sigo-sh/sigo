// 云备份密码的强度条 + 三条要求（SIGLA-1486）。强度档（zxcvbn 0–4）与各布尔都来自原生 view 的状态事件，本组件只呈现。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { PasswordInputState } from "../../../modules/sigla-key-vault/src";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon } from "../../ui";

const SEGMENTS = [1, 2, 3, 4] as const;

export function PasswordStrength({ state }: { readonly state: PasswordInputState }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const score = state.empty ? 0 : (state.score ?? 0);
  const barColor = state.strong ? colors.long : colors.short;
  const requirements = [
    { id: "length", met: state.longEnough === true, label: t`At least 9 characters` },
    {
      id: "strength",
      met: state.strong === true,
      label: t`Hard to guess (avoid common words and patterns)`,
    },
    { id: "match", met: state.matches === true, label: t`Both passwords match` },
  ];
  return (
    <View testID="cloud-backup-strength" className="gap-2">
      <View className="flex-row gap-1.5">
        {SEGMENTS.map((segment) => (
          <View
            key={segment}
            className="h-1 flex-1 rounded-full"
            style={{ backgroundColor: score >= segment ? barColor : colors.fill2 }}
          />
        ))}
      </View>
      {requirements.map((requirement) => (
        <View
          key={requirement.id}
          testID={`cloud-backup-requirement-${requirement.id}`}
          accessibilityState={{ checked: requirement.met }}
          className="flex-row items-center gap-2"
        >
          <Icon
            name={requirement.met ? "checkmark-circle" : "ellipse-outline"}
            size={16}
            color={requirement.met ? colors.long : colors.text3}
          />
          <Text className="font-normal text-body text-muted-foreground">{requirement.label}</Text>
        </View>
      ))}
    </View>
  );
}
