// 个人主页顶栏（SIGLA-2088）：本人中间「账户名 ▾」切账户 + 分享；他人 分享 + 更多（复制链接 / 屏蔽）。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { Address } from "@sigla/shared-kernel";

import { useAuthedWalletIdentity } from "../../../platform/auth/AuthGate";
import { deriveWalletDisplayName } from "../../../platform/auth/loginIdentity";
import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Header, Icon } from "../../../ui";
import { AccountsSheetHost, useAccountsSheet } from "../../settings/account/AccountsSheet";
import { ProfileMenu } from "./ProfileMenu";
import { usePublicUserSharing } from "./usePublicUserSharing";

export function ProfileHeader({
  isSelf,
  userId,
  username,
  apiOrigin,
  selfAddress,
  canBlock,
}: {
  readonly isSelf: boolean;
  readonly userId: string;
  readonly username: string | undefined;
  readonly apiOrigin: string | null;
  readonly selfAddress: Address | undefined;
  readonly canBlock: boolean;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const accountsSheet = useAccountsSheet({ navigate: (href) => router.push(href) });
  const colors = useThemeColors();
  const sharing = usePublicUserSharing(userId);
  const identity = useAuthedWalletIdentity();
  const { accounts } = useSavedAccounts();
  const account = accounts.find((saved) => saved.address === selfAddress);
  const accountName =
    selfAddress === undefined || identity === undefined
      ? t`My Profile`
      : deriveWalletDisplayName(i18n, { nickname: account?.nickname }, selfAddress);
  const share = (
    <Pressable
      testID="public-user-share"
      accessibilityRole="button"
      accessibilityLabel={t`Share profile`}
      disabled={sharing.pending}
      onPress={() => {
        void sharing.share();
      }}
      className="h-9 w-9 items-center justify-center"
    >
      <Icon name="share-outline" size={20} color={colors.foreground} />
    </Pressable>
  );
  return (
    <>
      <Header
        title={isSelf ? t`My Profile` : (username ?? t`Public Profile`)}
        border={false}
        titleView={
          isSelf ? (
            <Pressable
              testID="profile-account-switch"
              accessibilityRole="button"
              accessibilityLabel={`${t`Switch account`} · ${accountName}`}
              onPress={() => void accountsSheet.open()}
              className="h-9 flex-row items-center gap-1 px-3"
            >
              <Text className="text-body font-bold text-foreground">{accountName}</Text>
              <Icon name="chevron-down" size={14} color={colors.mutedForeground} />
            </Pressable>
          ) : undefined
        }
        right={
          <View className="flex-row items-center">
            {share}
            {!isSelf && username !== undefined && (
              <ProfileMenu
                userId={userId}
                username={username}
                apiOrigin={apiOrigin}
                canBlock={canBlock}
              />
            )}
          </View>
        }
      />
      {/* 本人页顶栏账户名弹账户 sheet（ADR-0286 §3-1 2026-11-20）；sheet 声明在顶栏之外，不进原生栏的视图树 */}
      {isSelf && <AccountsSheetHost controls={accountsSheet} />}
    </>
  );
}
