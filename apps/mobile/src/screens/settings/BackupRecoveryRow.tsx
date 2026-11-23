import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { SettingsRow } from "../../ui";
import { useBackupOverview } from "../wallet/backup-recovery/useBackupOverview";

/** Security 页 Wallet 组的「Backup & recovery」行：未备份挂警示点 + 值（SIGLA-1548 中枢的唯一入口之一）。 */
export function BackupRecoveryRow() {
  const { t } = useLingui();
  const router = useRouter();
  const overview = useBackupOverview();
  const value =
    overview?.status === "atRisk"
      ? t`Not backed up`
      : overview?.status === "backedUp"
        ? t`Backed up`
        : undefined;

  return (
    <SettingsRow
      label={t`Backup & recovery`}
      dot={overview?.status === "atRisk"}
      {...(value === undefined ? {} : { value })}
      chevron
      last={false}
      testID="backup-recovery-row"
      onPress={() => router.push("/wallet/backup-recovery")}
    />
  );
}
