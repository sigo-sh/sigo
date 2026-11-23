import { useLingui } from "@lingui/react/macro";

import { THEME_PREFERENCES, type ThemePreference } from "../../platform/theme/themePreference";
import { setMobileThemePreference } from "../../platform/theme/themeRuntime";
import { useThemePreference } from "../../platform/theme/themeState";
import { ChoiceSheet, SettingsRow, Sheet, useSheet } from "../../ui";
import { useThemeLabels } from "./useThemeLabels";

/**
 * Appearance 页的 Theme 行（SIGLA-2071，承 SIGLA-520 / 796）——一行显示当前值 + 单选下沉 `ChoiceSheet`，
 * `system` 档保留（不得降级成 Dark mode 单 toggle）。选择 sheet 由本组件自持（ADR-0233，SIGLA-1908）。
 */
export function ThemePreferenceRow() {
  const { t } = useLingui();
  const preference = useThemePreference();
  const labels = useThemeLabels();
  const themeSheet = useSheet<ThemePreference>();
  const themeLabel = t({ message: "Theme", context: "theme-preference" });

  return (
    <>
      <SettingsRow
        label={themeLabel}
        value={labels[preference]}
        chevron
        testID="theme-row"
        accessibilityLabel={themeLabel}
        onPress={() => void themeSheet.present()}
      />
      <Sheet controller={themeSheet} testID="theme-sheet">
        <ChoiceSheet
          title={themeLabel}
          testID="theme-choice"
          options={THEME_PREFERENCES.map((option) => ({ value: option, label: labels[option] }))}
          value={preference}
          onSelect={(option) => {
            // 关闭策略归容器（ChoiceSheet 不自关）：本地展示偏好选完即写、即关。
            setMobileThemePreference(option);
            themeSheet.confirm(option);
          }}
        />
      </Sheet>
    </>
  );
}
