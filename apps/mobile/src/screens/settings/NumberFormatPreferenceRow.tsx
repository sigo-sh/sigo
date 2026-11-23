import { useLingui } from "@lingui/react/macro";

import { NUMBER_FORMATS, type NumberFormat } from "@sigla/shared-kernel";
import { resetNumberFormat, setNumberFormat, useNumberFormat } from "@sigla/trade-settings";

import { Button, ChoiceSheet, SettingsRow, Sheet, useSheet } from "../../ui";

/** 档位取值含 `,` `.` 与不换行空格，不适合当 testID——落成分组符-小数点的 kebab 名。 */
const OPTION_TEST_ID: Readonly<Record<NumberFormat, string>> = {
  "1,234.56": "number-format-choice-comma-dot",
  "1.234,56": "number-format-choice-dot-comma",
  "1234,56": "number-format-choice-none-comma",
  "1 234,56": "number-format-choice-space-comma",
};

/**
 * Number format 行（SIGLA-1084，web 半边 SIGLA-1038 / ADR-0168）——官方 4 档单选 + 一键 Reset。
 * 读写 `@sigla/trade-settings` 的 `numberFormat`（两壳同一字段）；只影响展示，输入框解析不变。
 * 档位取值即示例串，直接当选项文案，无需翻译。选择 sheet 由本组件自持（ADR-0233，SIGLA-1908）。
 */
export function NumberFormatPreferenceRow() {
  const { t } = useLingui();
  const numberFormat = useNumberFormat();
  const label = t`Number format`;
  const formatSheet = useSheet<NumberFormat | "reset">();

  return (
    <>
      <SettingsRow
        label={label}
        value={numberFormat}
        chevron
        testID="number-format-row"
        accessibilityLabel={label}
        onPress={() => void formatSheet.present()}
      />
      <Sheet controller={formatSheet} testID="number-format-sheet">
        <ChoiceSheet
          title={label}
          testID="number-format-choice"
          options={NUMBER_FORMATS.map((format) => ({
            value: format,
            label: format,
            testID: OPTION_TEST_ID[format],
          }))}
          value={numberFormat}
          onSelect={(format) => {
            // 关闭策略归容器（ChoiceSheet 不自关）：本地展示偏好选完即写、即关。
            setNumberFormat(format);
            formatSheet.confirm(format);
          }}
          headerRight={
            <Button
              testID="number-format-reset"
              variant="link"
              size="regular"
              onPress={() => {
                resetNumberFormat();
                formatSheet.confirm("reset");
              }}
            >
              {t`Reset`}
            </Button>
          }
        />
      </Sheet>
    </>
  );
}
