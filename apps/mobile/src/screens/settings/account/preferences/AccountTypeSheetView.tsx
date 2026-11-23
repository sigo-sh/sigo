// Account Type sheet body（SIGLA-503）—— 镜像 web AccountTypeDialog 语义：三个产品模式卡
// （Unified / Portfolio Margin / Manual）+ 官方说明 + 选中 check + Portfolio Margin 资格提示 + Confirm。
// presentational：当前权威模式、暂选值、pending 与写提交都由容器（AccountTypeSheet）算并注入；
// 本体不读 account、不调写 hook。真签名写 → 显式 Confirm，与 web、与 MarginModeSheetView 一致。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { AccountType } from "@sigla/account";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Button, Callout, Icon } from "../../../../ui";
import { useAccountTypeCopy } from "./accountTypeCopy";

const ACCOUNT_TYPES: readonly AccountType[] = ["unified", "portfolioMargin", "manual"];

export function AccountTypeSheetView({
  selected,
  disabled,
  isPending,
  onSelect,
  onConfirm,
}: {
  selected: AccountType;
  /** 值没变 / in-flight 时禁 Confirm；由容器裁决，本体不重算。 */
  disabled: boolean;
  isPending: boolean;
  onSelect: (accountType: AccountType) => void;
  onConfirm: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const copy = useAccountTypeCopy();
  return (
    <View className="gap-1 pt-1">
      {ACCOUNT_TYPES.map((accountType) => {
        const on = selected === accountType;
        return (
          <Pressable
            key={accountType}
            testID={`account-type-option-${accountType}`}
            accessibilityLabel={copy.optionLabels[accountType]}
            accessibilityRole="radio"
            accessibilityState={{ disabled: isPending, selected: on }}
            disabled={isPending}
            onPress={() => onSelect(accountType)}
            className={`flex-row items-start justify-between gap-3 border-b border-hair py-3.5 ${isPending ? "opacity-60" : ""}`}
          >
            <View className="flex-1">
              <Text className={`text-title font-bold ${on ? "text-primary" : "text-foreground"}`}>
                {copy.optionLabels[accountType]}
              </Text>
              <Text className="font-normal mt-1 text-label leading-relaxed text-text-3">
                {copy.descriptions[accountType]}
              </Text>
            </View>
            {on && <Icon name="checkmark" size={18} color={colors.primary} />}
          </Pressable>
        );
      })}

      {/* Portfolio Margin 的资格提示照抄官方口径；资格本身由 HL 裁决，客户端不自行推导（票面 out of scope）。 */}
      {selected === "portfolioMargin" && (
        <Callout testID="portfolio-margin-note" tone="short" align="center" className="mt-3">
          {t`Account value must be <$25m to use portfolio margin in beta mode.`}
        </Callout>
      )}

      <View className="pt-3">
        <Button
          testID="account-type-confirm"
          variant="primary"
          size="large"
          full
          disabled={disabled}
          onPress={onConfirm}
        >
          {isPending ? t`Submitting…` : t`Confirm`}
        </Button>
      </View>
    </View>
  );
}
