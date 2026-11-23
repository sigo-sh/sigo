import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { ArrowPair, Icon, SettingsRow } from "../../ui";

/** Appearance 页「Up / down colors」行：当前配色的上下箭头预览 + chevron，进全屏 Colors 屏（SIGLA-803）。 */
export function ColorsPreferenceRow() {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const label = t`Up / down colors`;

  return (
    <SettingsRow
      label={label}
      last={false}
      testID="colors-row"
      accessibilityLabel={label}
      onPress={() => router.push("/colors")}
      control={
        <View className="flex-row items-center gap-2">
          <ArrowPair up={colors.long} down={colors.short} size={17} />
          <Icon name="chevron-forward" size={17} color={colors.text3} />
        </View>
      }
    />
  );
}
