// 本机钱包的逐钱包读模型（ADR-0009 / ADR-0323 §5）：备份判据、关云回退与默认名序号都在这里算好，
// 壳的备份总览 / 重置清单 / 关云影响 / 助记词名只拿结果做投影与本地化，不另认规则。
import {
  backupStateWithoutCloud,
  defaultWalletNumberOf,
  hasCloudBackup,
  isBackedUp,
  type BackupState,
  type LocalWallet,
} from "./localWallet";

export interface LocalWalletView<W extends LocalWallet = LocalWallet> {
  readonly wallet: W;
  /** 至少一条备份腿（收款硬门判据）。 */
  readonly backedUp: boolean;
  /** 云端有备份。 */
  readonly cloud: boolean;
  /** 关闭云备份开关后的备份态（与命令实际回退同一份规则）及届时是否仍算已备份。 */
  readonly withoutCloud: { readonly backup: BackupState; readonly backedUp: boolean };
  /** 默认名「Recovery phrase N」的 N（壳按语言渲染）；导入私钥 / 用户改过的名字 ⇒ undefined。 */
  readonly defaultNumber: number | undefined;
}

export function localWalletViewOf<W extends LocalWallet>(wallet: W): LocalWalletView<W> {
  const withoutCloud = backupStateWithoutCloud(wallet);
  return {
    wallet,
    backedUp: isBackedUp(wallet),
    cloud: hasCloudBackup(wallet),
    withoutCloud: { backup: withoutCloud, backedUp: isBackedUp({ backup: withoutCloud }) },
    defaultNumber: wallet.kind === "seed" ? defaultWalletNumberOf(wallet.name) : undefined,
  };
}
