import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { shortenAddress } from "@sigla/shared-kernel";
import { useUserProfile, useUserSession } from "@sigla/users";

import { useAuthGateBranch } from "../../../../platform/auth/AuthGate";
import { isProfileCapabilityAvailable } from "../../../../platform/users/profileCapability";
import { useUserProfileEntryAvailable } from "../../../../platform/users/useUserProfileEntryAvailable";
import { SettingsGroup, SettingsRow, useSheet } from "../../../../ui";
import { useBackupOverview } from "../../../wallet/backup-recovery/useBackupOverview";
import { AccountTypeSheet } from "./AccountTypeSheet";
import { useCurrentAccountTypeLabel } from "./useCurrentAccountTypeLabel";

/**
 * Preferences 的 Account 组：iOS testnet 访客也能进入公开主页与查找，钱包设置只对已登录账户显示。
 * 常量 demand（不引 `ScreenDemandBoundary`）：本屏是 pushed overlay 路由，
 * pop 即真卸载，无需壳级失焦即断数据那一套（ADR-0130 决策 1 的默认值天然覆盖）。
 */
export function AccountPreferenceSection() {
  const { t } = useLingui();
  const router = useRouter();
  const branch = useAuthGateBranch();
  const accountTypeLabel = useCurrentAccountTypeLabel();
  const backupOverview = useBackupOverview();
  const publicProfilesAvailable = isProfileCapabilityAvailable();
  const profileEntryAvailable = useUserProfileEntryAvailable();
  const userSession = useUserSession();
  const profileRead = useUserProfile();
  const accountTypeSheet = useSheet();

  if (branch.kind !== "authed" && !publicProfilesAvailable) return null;

  return (
    <SettingsGroup title={t`Account`}>
      {publicProfilesAvailable && (
        <SettingsRow
          label={t`My Profile`}
          chevron
          accessibilityRole="button"
          testID="account-my-profile"
          onPress={() => router.push("/users/me")}
        />
      )}
      {branch.kind === "authed" && (
        <SettingsRow
          label={t`Wallet`}
          value={shortenAddress(branch.address)}
          chevron
          testID="wallet-row"
          onPress={() => router.push("/account-detail")}
        />
      )}
      {branch.kind === "authed" && (
        <>
          <SettingsRow
            label={t`Account mode`}
            value={accountTypeLabel}
            chevron
            testID="account-type-row"
            onPress={() => void accountTypeSheet.present()}
          />
          <AccountTypeSheet controller={accountTypeSheet} />
        </>
      )}
      {/*
        个人资料（SIGLA-1631）：只在 iOS testnet 且这个构建真能看 / 能登录时出现。
      */}
      {branch.kind === "authed" && profileEntryAvailable && (
        <SettingsRow
          label={t`Profile`}
          value={
            !userSession.sessionPresent || profileRead.profile === null
              ? undefined
              : (profileRead.profile.username ?? t`No username`)
          }
          chevron
          testID="profile-row"
          onPress={() => router.push("/profile")}
        />
      )}
      {/* 备份与助记词管理的唯一入口（SIGLA-1548）；重置钱包随之收进中枢底部。 */}
      {branch.kind === "authed" && (
        <SettingsRow
          label={t`Backup & recovery`}
          dot={backupOverview?.status === "atRisk"}
          value={
            backupOverview === undefined
              ? undefined
              : backupOverview.status === "atRisk"
                ? t`Not backed up`
                : backupOverview.status === "backedUp"
                  ? t`Backed up`
                  : undefined
          }
          chevron
          last
          testID="backup-recovery-row"
          onPress={() => router.push("/wallet/backup-recovery")}
        />
      )}
    </SettingsGroup>
  );
}
