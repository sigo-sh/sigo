// 本地钱包备份状态的展示文案：本机钱包卡片与账户详情的 Backup 行共用一份。
import { useLingui } from "@lingui/react/macro";

import type { BackupState } from "@sigla/wallet";

export function useBackupStateLabel(state: BackupState): string {
  const { t } = useLingui();
  return {
    unbacked: t`Not backed up`,
    manualVerified: t`Written down`,
    cloudBacked: t`Cloud backup`,
    fullyBacked: t`Written down + cloud`,
  }[state];
}
