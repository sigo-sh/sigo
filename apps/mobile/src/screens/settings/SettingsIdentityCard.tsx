import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { visibleSavedAccounts } from "@sigla/account/shell";
import { shortenAddress } from "@sigla/shared-kernel";

import { useActiveSavedAccount, useSavedAccounts } from "../../platform/auth/useActiveSavedAccount";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Blockie, Card, Icon } from "../../ui";
import { AccountsSheetHost, useAccountsSheet } from "./account/AccountsSheet";
import { useAccountDisplayName } from "./account/useAccountDisplayName";

/** 稿身份卡：当前账户名 + 短地址 + 账户数，整张点开账户 sheet。访客（无活跃账户）不渲染。 */
export function SettingsIdentityCard() {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const account = useActiveSavedAccount();
  const { accounts } = useSavedAccounts();
  const visibleAccounts = visibleSavedAccounts(accounts);
  const displayNameOf = useAccountDisplayName();
  const accountsSheet = useAccountsSheet({ navigate: (href) => router.push(href) });
  if (account === undefined) return null;

  const count = visibleAccounts.length;
  return (
    <>
      <Card
        pad="md"
        radius="grouped"
        testID="settings-identity-card"
        accessibilityRole="button"
        onPress={() => void accountsSheet.open()}
        className="flex-row items-center gap-3"
      >
        <Blockie address={account.address} size={52} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="text-title font-semibold text-foreground">
            {displayNameOf(account)}
          </Text>
          <Text numberOfLines={1} className="font-mono text-label text-text-3">
            {shortenAddress(account.address)}
          </Text>
        </View>
        <Text className="text-body text-text-3">
          {count === 1 ? t`1 account` : t({ message: `${count} accounts` })}
        </Text>
        <Icon name="chevron-forward" size={16} color={colors.text3} />
      </Card>
      <AccountsSheetHost controls={accountsSheet} />
    </>
  );
}
