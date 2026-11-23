// 中枢 / 助记词详情共用的条目小件：账户数（复数）、条目副行（账户数 · 备份态）。警示点走 SettingsRow 的 dot。
// 备份语境账户数一律含隐藏（SIGLA-1566）；状态卡在有隐藏时附「includes hidden」。
import { Text } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";

import type { BackupState } from "@sigla/wallet";

import { useBackupStateLabel } from "../useBackupStateLabel";

export function AccountCountLabel({
  count,
  atRisk = false,
  includesHidden = false,
}: {
  readonly count: number;
  readonly atRisk?: boolean;
  /** 状态卡：数含隐藏且当前确有隐藏账户时注明口径。 */
  readonly includesHidden?: boolean;
}) {
  const { t } = useLingui();
  if (atRisk) {
    return <Plural value={count} one="# account at risk" other="# accounts at risk" />;
  }
  return (
    <>
      <Plural value={count} one="# account" other="# accounts" />
      {includesHidden ? (
        <>
          {" · "}
          {t`includes hidden`}
        </>
      ) : null}
    </>
  );
}

/** 条目副行：`count` 给了就是「N accounts · 备份态」，否则只有备份态（导入私钥恒一个账户）。 */
export function BackupEntrySub({
  count,
  backup,
}: {
  readonly count?: number;
  readonly backup: BackupState;
}) {
  const backupLabel = useBackupStateLabel(backup);
  return (
    <Text className="mt-0.5 text-label text-text-3">
      {count !== undefined && (
        <>
          <AccountCountLabel count={count} />
          {" · "}
        </>
      )}
      {backupLabel}
    </Text>
  );
}
