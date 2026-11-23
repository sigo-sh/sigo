// 关闭 App 级云备份开关前的影响清单（SIGLA-1550 · ADR-0183 决策 1）：哪些条目会失去云这条腿——只有云 ⇒ 变为未备份
// （收款硬门随之生效），另有手抄 ⇒ 只剩手抄。回退后的备份态由 wallet 读模型算好（条目上的 `withoutCloud`，与 wallet 命令同一份规则）。纯函数，零 IO。
import type { BackupState } from "@sigla/wallet";

import type { BackupOverview, KeyEntry, PhraseEntry } from "./backupOverview";

export type CloudBackupOffEntry =
  | { readonly kind: "phrase"; readonly entry: PhraseEntry; readonly after: BackupState }
  | { readonly kind: "key"; readonly entry: KeyEntry; readonly after: BackupState };

export interface CloudBackupOffImpact {
  /** 关闭后变为未备份的条目（这些账户的收款会被锁住）。 */
  readonly becomeUnbacked: readonly CloudBackupOffEntry[];
  /** 关闭后只剩手抄的条目。 */
  readonly keepManual: readonly CloudBackupOffEntry[];
}

export function cloudBackupOffImpact(overview: BackupOverview): CloudBackupOffImpact {
  const affected = [
    ...overview.phrases.map((entry) => ({ kind: "phrase" as const, entry })),
    ...overview.keys.map((entry) => ({ kind: "key" as const, entry })),
  ].flatMap((item): CloudBackupOffEntry[] => {
    const after = item.entry.withoutCloud.backup;
    return after === item.entry.backup ? [] : [{ ...item, after }];
  });
  return {
    becomeUnbacked: affected.filter((item) => !item.entry.withoutCloud.backedUp),
    keepManual: affected.filter((item) => item.entry.withoutCloud.backedUp),
  };
}
