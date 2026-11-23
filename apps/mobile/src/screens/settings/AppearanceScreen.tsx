import { ScrollView } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Header, Screen, SettingsGroup } from "../../ui";
import { ColorsPreferenceRow } from "./ColorsPreferenceRow";
import { HapticsPreferenceRow } from "./HapticsPreferenceRow";
import { NumberFormatPreferenceRow } from "./NumberFormatPreferenceRow";
import { ThemePreferenceRow } from "./ThemePreferenceRow";

/** Appearance 子页（SIGLA-2071，稿 `mobile-settings-appearance`）：Theme · Numbers（颜色 / 数字格式）· Feel（触觉）。 */
export function AppearanceScreen() {
  const { t } = useLingui();

  return (
    <Screen surface="grouped" underHeader testID="settings-appearance-screen">
      <Header title={t`Appearance`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        <SettingsGroup caption={t`Theme`}>
          <ThemePreferenceRow />
        </SettingsGroup>
        <SettingsGroup
          caption={t`Numbers`}
          footer={t`Applies to prices, balances and PnL across the app.`}
        >
          <ColorsPreferenceRow />
          <NumberFormatPreferenceRow />
        </SettingsGroup>
        <SettingsGroup caption={t`Feel`}>
          <HapticsPreferenceRow />
        </SettingsGroup>
      </ScrollView>
    </Screen>
  );
}
