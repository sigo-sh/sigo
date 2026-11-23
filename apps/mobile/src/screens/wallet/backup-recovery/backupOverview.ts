// Backup & recovery 中枢的读模型（SIGLA-1548，ADR-0182 · 稿 `backup.jsx` `BackupRecoveryScreen`）：把本机本地钱包的备份态
// 与已保存账户合成「整体安不安全」+ 逐粒助记词 / 逐把导入私钥的条目。
// - 风险账户 = 能签名、所属钱包未备份（含隐藏账户：隐藏只是不显示，key 照样只在本机）。
// - 助记词账户数含隐藏账户（隐藏只是不显示，仍由这粒助记词管着）。
// - 状态卡「N accounts」与助记词条目同一口径：能签名账户（含隐藏），备份语境不跟切换页的「可见账户」走（SIGLA-1566）。
// - 备份判据仍是逐钱包状态机，由 wallet 的逐钱包读模型（`localWalletViewsOf`）算好；App 级 iCloud 开关在后续票（SIGLA-1549）。
// 纯函数，零 IO。
import type { SavedAccount } from "@sigla/account";
import { normalizeAddress, type Address } from "@sigla/shared-kernel";
import type { BackupState, LocalWalletView } from "@sigla/wallet";

export interface PhraseEntry {
  readonly vaultId: Address;
  /** 落盘的助记词名（默认名由壳按 locale 渲染）。 */
  readonly name: string;
  /** 本机挂在这粒助记词下的已保存账户数（含隐藏）。 */
  readonly accountCount: number;
  readonly backup: BackupState;
  /** 关闭云备份后的备份态与届时是否仍算已备份（wallet 读模型给出，关云影响清单用）。 */
  readonly withoutCloud: LocalWalletView["withoutCloud"];
  readonly atRisk: boolean;
  /** 默认名「Recovery phrase N」的 N（壳按 locale 渲染）；用户改过名 ⇒ undefined。 */
  readonly defaultNumber: number | undefined;
}

export interface KeyEntry {
  readonly vaultId: Address;
  /** 导入私钥对应的已保存账户；元数据与列表短暂不一致时缺席。 */
  readonly account: SavedAccount | undefined;
  readonly backup: BackupState;
  readonly withoutCloud: LocalWalletView["withoutCloud"];
  readonly atRisk: boolean;
}

/** `nothingToBackUp` = 本机没有助记词也没有导入私钥（空）。 */
export type BackupStatus = "backedUp" | "atRisk" | "nothingToBackUp";

export interface BackupOverview {
  readonly status: BackupStatus;
  readonly phrases: readonly PhraseEntry[];
  readonly keys: readonly KeyEntry[];
  /** 能签名（含隐藏）、所属钱包未备份的账户数。 */
  readonly atRiskAccounts: number;
  /** 能签名的账户数（含隐藏；状态卡「N accounts」与助记词条目同一口径）。 */
  readonly signingAccounts: number;
  /** 能签名账户里是否有隐藏的——状态卡用来注明「含隐藏」。 */
  readonly hasHiddenSigningAccounts: boolean;
  /** 各钱包最近一次备份状态变化里最新的那个（ms）；从没备份过 = `undefined`。 */
  readonly lastBackupAt: number | undefined;
}

function vaultOf(account: SavedAccount): Address | undefined {
  return account.source.kind === "localSeed" || account.source.kind === "importedKey"
    ? normalizeAddress(account.source.vaultId)
    : undefined;
}

export function buildBackupOverview(input: {
  readonly accounts: readonly SavedAccount[];
  /** wallet 的逐钱包读模型（`localWalletViewsOf()`，备份判据已算好）。 */
  readonly wallets: readonly LocalWalletView[];
}): BackupOverview {
  const { accounts, wallets } = input;
  const byCreation = [...wallets].sort((a, b) => a.wallet.createdAt - b.wallet.createdAt);
  const viewById = new Map(wallets.map((view) => [view.wallet.vaultId, view]));

  const phrases = byCreation.flatMap(({ wallet, ...view }): PhraseEntry[] =>
    wallet.kind !== "seed"
      ? []
      : [
          {
            vaultId: wallet.vaultId,
            name: wallet.name,
            accountCount: accounts.filter((account) => vaultOf(account) === wallet.vaultId).length,
            backup: wallet.backup,
            withoutCloud: view.withoutCloud,
            atRisk: !view.backedUp,
            defaultNumber: view.defaultNumber,
          },
        ],
  );
  const keys = byCreation.flatMap(({ wallet, ...view }): KeyEntry[] =>
    wallet.kind !== "importedKey"
      ? []
      : [
          {
            vaultId: wallet.vaultId,
            account: accounts.find((account) => vaultOf(account) === wallet.vaultId),
            backup: wallet.backup,
            withoutCloud: view.withoutCloud,
            atRisk: !view.backedUp,
          },
        ],
  );

  const atRiskAccounts = accounts.filter((account) => {
    const vaultId = vaultOf(account);
    const view = vaultId === undefined ? undefined : viewById.get(vaultId);
    return view !== undefined && !view.backedUp;
  }).length;

  const updates = wallets.flatMap(({ wallet }) =>
    wallet.backupUpdatedAt === undefined ? [] : [wallet.backupUpdatedAt],
  );
  const signing = accounts.filter((account) => vaultOf(account) !== undefined);

  return {
    status:
      wallets.length === 0
        ? "nothingToBackUp"
        : wallets.every((view) => view.backedUp)
          ? "backedUp"
          : "atRisk",
    phrases,
    keys,
    atRiskAccounts,
    signingAccounts: signing.length,
    hasHiddenSigningAccounts: signing.some((account) => account.hidden),
    lastBackupAt: updates.length === 0 ? undefined : Math.max(...updates),
  };
}
