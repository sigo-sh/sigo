import { useLingui } from "@lingui/react/macro";

import { LOCALES } from "@sigla/i18n-locales";

import { useMobileLocaleStore } from "../../platform/i18n/localeStore";
import { ChoiceSheet, SettingsRow, Sheet, useSheet } from "../../ui";

/**
 * Settings 根页的 Language 行（SIGLA-796）——从旧版 `SettingsGroup fill` 铺满改为
 * 一行 + `ChoiceSheet`，本屏不再需要吃满剩余高度的自带滚动容器，整屏恢复正常滚动。
 * 选择 sheet 由本组件自持（ADR-0233，SIGLA-1908）。
 */
export function LanguagePreferenceRow() {
  const { t } = useLingui();
  const locale = useMobileLocaleStore((state) => state.locale);
  const setLocale = useMobileLocaleStore((state) => state.setLocale);
  const currentName = LOCALES.find((option) => option.lang === locale)?.name ?? locale;
  const languageLabel = t`Language`;
  const languageSheet = useSheet<string>();

  return (
    <>
      <SettingsRow
        label={languageLabel}
        value={currentName}
        chevron
        testID="language-row"
        accessibilityLabel={languageLabel}
        onPress={() => void languageSheet.present()}
      />
      <Sheet controller={languageSheet} testID="language-sheet">
        <ChoiceSheet
          title={languageLabel}
          testID="language-choice"
          options={LOCALES.map((option) => ({ value: option.lang, label: option.name }))}
          value={locale}
          onSelect={(lang) => {
            // 关闭策略归容器（ChoiceSheet 不自关）：本地展示偏好选完即写、即关。
            setLocale(lang);
            languageSheet.confirm(lang);
          }}
        />
      </Sheet>
    </>
  );
}
