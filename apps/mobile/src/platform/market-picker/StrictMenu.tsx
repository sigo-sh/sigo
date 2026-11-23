// Strict 模式入口（稿 market-picker.jsx）：All markets 页导航栏右槽 `Strict ⌄` → 「Token List」单选。
// 值是全局偏好（ADR-0143），统一搜索同读这一份；只在 All / Spot tab 露出（`showsStrictToggle`）。
import { Pressable, Text } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { setMarketSelectorStrict, useMarketSelectorPreferences } from "@sigla/market-selector";

import { ChoiceSheet, Icon } from "../../ui";
import { useThemeColors } from "../theme/useThemeColors";

type TokenListOption = "strict" | "all";

export function StrictMenuButton({
  testIDPrefix,
  strict,
  onPress,
}: {
  readonly testIDPrefix: string;
  readonly strict: boolean;
  readonly onPress: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const label = strict ? t`Strict` : t`All tokens`;
  return (
    <Pressable
      testID={`${testIDPrefix}-strict-menu`}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={t`Choose which tokens to list`}
      hitSlop={8}
      onPress={onPress}
      className="flex-row items-center gap-[3px]"
    >
      <Text className="text-muted-foreground text-body font-semibold">{label}</Text>
      <Icon accessible={false} name="chevron-down" size={14} color={colors.text3} />
    </Pressable>
  );
}

/** 「Token List」单选 body：选中即写偏好，收起由呈现方经 `onDone` 裁决（ChoiceSheet 不负责关闭）。 */
export function TokenListChoices({
  testIDPrefix,
  onDone,
}: {
  readonly testIDPrefix: string;
  readonly onDone: () => void;
}) {
  const { t } = useLingui();
  const { strict } = useMarketSelectorPreferences();
  return (
    <ChoiceSheet<TokenListOption>
      testID={`${testIDPrefix}-token-list`}
      title={<Trans>Token List</Trans>}
      value={strict ? "strict" : "all"}
      options={[
        { value: "strict", label: t`Strict`, description: t`Show verified tokens only.` },
        {
          value: "all",
          label: t`All tokens`,
          description: t`Include unverified tokens. Check contract details before trading.`,
        },
      ]}
      onSelect={(value) => {
        setMarketSelectorStrict(value === "strict");
        onDone();
      }}
    />
  );
}
