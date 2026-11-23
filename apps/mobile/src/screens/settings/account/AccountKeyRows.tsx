// 账户详情的密钥一组（SIGLA-1485 · spec US 59 / 60）：按账户来源露导出入口，两条腿各自负责。
// - 本地钱包账户（助记词派生 / 导入私钥）：查看本账户私钥（原生展示页，过 user presence、无复制）。
//   导入私钥另有备份行（它的备份 / 导出 / 移除留在账户详情）；助记词的备份 / 删除归 Backup & recovery → 助记词详情（SIGLA-1548）。
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { SavedAccount } from "@sigla/account";
import { savedAccountCapabilitiesOf } from "@sigla/account/shell";
import type { Address } from "@sigla/shared-kernel";

import { useLocalWallets } from "../../../platform/key-vault/localWallets";
import { SettingsGroup, SettingsRow } from "../../../ui";
import { useBackupStateLabel } from "../../wallet/useBackupStateLabel";

export function AccountKeyRows({ account }: { readonly account: SavedAccount | undefined }) {
  const { t } = useLingui();
  const router = useRouter();
  const { canExportKey } = savedAccountCapabilitiesOf(account);
  if (account === undefined || !canExportKey) return null;

  const { address, source } = account;
  return (
    <SettingsGroup style={{ marginTop: 18 }}>
      {source.kind === "importedKey" && <BackupRow vaultId={source.vaultId} />}
      <SettingsRow
        testID="account-detail-export-key"
        label={t`Export private key`}
        chevron
        onPress={() => router.push({ pathname: "/wallet/export", params: { address } })}
      />
    </SettingsGroup>
  );
}

/** 备份行：显示该账户所属本地钱包的备份状态，点进备份屏（手抄 / 加密云备份）。钱包未读回时不显示状态。 */
function BackupRow({ vaultId }: { readonly vaultId: Address }) {
  const { t } = useLingui();
  const router = useRouter();
  const wallet = useLocalWallets()?.find(
    (candidate) => candidate.vaultId === vaultId.toLowerCase(),
  );
  // hook 无条件调用；钱包未读回时不显示状态。
  const stateLabel = useBackupStateLabel(wallet?.backup ?? "unbacked");
  return (
    <SettingsRow
      testID="account-detail-backup"
      label={t`Backup`}
      {...(wallet === undefined ? {} : { value: stateLabel })}
      chevron
      last={false}
      onPress={() =>
        router.push({ pathname: "/wallet/backup", params: { vaultId, returnTo: "previous" } })
      }
    />
  );
}
