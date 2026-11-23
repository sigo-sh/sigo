import { ScrollView } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Header, Screen, SettingsGroup } from "../../ui";
import { AppLockPreferenceRow } from "./AppLockPreferenceRow";
import { BackupRecoveryRow } from "./BackupRecoveryRow";
import { DmPolicyRow } from "./DmPolicyRow";
import { KeyProtectionRow } from "./KeyProtectionRow";
import { ReadReceiptsRow } from "./ReadReceiptsRow";
import { SignInsGroup } from "./SignInsGroup";

/**
 * Security 子页（SIGLA-2071，稿 `mobile-settings-security`）：只放用户级的保护——App lock · Wallet（备份 / 密钥保护）·
 * Sign-ins（已登录电脑）。单账户的交易 key 归账户页的 Access，两边不混。
 */
export function SecurityScreen() {
  const { t } = useLingui();

  return (
    <Screen surface="grouped" underHeader testID="settings-security-screen">
      <Header title={t`Security`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        <SettingsGroup footer={t`Also asked before you export a key or reveal a recovery phrase.`}>
          <AppLockPreferenceRow />
        </SettingsGroup>
        <SettingsGroup
          caption={t`Wallet`}
          footer={t`Keys never leave this iPhone. Back up so you can restore them on a new device.`}
        >
          <BackupRecoveryRow />
          <KeyProtectionRow />
        </SettingsGroup>
        <SettingsGroup
          caption={t({ message: "Privacy", context: "privacy-section" })}
          footer={t`People you don’t follow land in Requests. Read receipts are mutual: turn them off and you won’t see your contacts’ receipts either.`}
        >
          <DmPolicyRow />
          <ReadReceiptsRow />
        </SettingsGroup>
        <SignInsGroup />
      </ScrollView>
    </Screen>
  );
}
