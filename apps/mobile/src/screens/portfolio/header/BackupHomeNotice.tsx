// Account 顶部「iCloud 备份失败」提醒（ADR-0183 决策 3，SIGLA-1551；SIGLA-1654 随 Home 下线从首页搬来）—— 照稿 backup.jsx 的 `BackupHomeNotice`：开关开着、静默同步
// 连续失败（队列一直没清空）时出现，点进 Backup & recovery 处理，× 收起本轮提醒（下一次同步仍失败会再亮——失败没有被解决）。
// 计数 = 秘密还排在队列里的本地钱包名下的账户；只差元数据没同步时计数为 0，换「备份不是最新」的说法。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { accountsAwaitingCloudBackup } from "@sigla/account/shell";

import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import {
  useCloudBackupSyncStatus,
  type CloudBackupSyncStatus,
} from "../../../platform/key-vault/cloudBackupSyncRunner";
import { useCloudBackupSettings } from "../../../platform/key-vault/localWallets";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon } from "../../../ui";

export function BackupHomeNotice() {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const enabled = useCloudBackupSettings()?.enabled === true;
  const status = useCloudBackupSyncStatus();
  const { accounts } = useSavedAccounts();
  // 收起的是「这一次」的失败：状态换了（又同步了一次、仍失败）就再亮
  const [dismissed, setDismissed] = useState<CloudBackupSyncStatus | undefined>(undefined);
  const count = accountsAwaitingCloudBackup(status.pending, accounts);

  if (!enabled || !status.stalled || dismissed === status) return null;

  return (
    <View
      testID="home-backup-notice"
      className="mx-gutter mt-4 flex-row items-center gap-3 rounded-card bg-warning/15 py-3 pl-3.5 pr-1.5"
    >
      <Icon name="alert-circle" size={18} color={colors.warning} />
      <Pressable
        testID="home-backup-notice-open"
        accessibilityRole="button"
        className="min-w-0 flex-1"
        onPress={() => router.push("/wallet/backup-recovery")}
      >
        <Text className="text-body font-bold text-foreground">
          {count > 0 ? (
            <Plural
              value={count}
              one="# account isn’t backed up"
              other="# accounts aren’t backed up"
            />
          ) : (
            t`Your iCloud backup isn’t up to date`
          )}
        </Text>
        <Text className="mt-0.5 text-label text-muted-foreground">{t`iCloud backup failed. Tap to fix.`}</Text>
      </Pressable>
      <Pressable
        testID="home-backup-notice-dismiss"
        accessibilityRole="button"
        accessibilityLabel={t`Dismiss`}
        hitSlop={8}
        className="h-8 w-8 items-center justify-center"
        onPress={() => setDismissed(status)}
      >
        <Icon name="close" size={14} color={colors.text3} />
      </Pressable>
    </View>
  );
}
