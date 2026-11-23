// 重置钱包页的逐项读模型（SIGLA-1531 / ADR-0181 决策 3）：把本机每个钱包 / 账户标上「重置后怎么找回」。
// - 助记词钱包 / 导入私钥钱包：按备份态——云备份 ⇒ 安全；只手抄 ⇒ 安全（凭纸条找回）；都没有 ⇒ 风险，给就地补救
//   （助记词与导入私钥都是「Back up」，BackupWalletScreen 两种秘密同一入口）。
// - mobile 没有社交 / 外部钱包 / 关联桌面 / 观察地址（ADR-0182），
//   领域收紧前（SIGLA-1545）残留的这类条目不进清单（重置照常清掉它们，没有可找回的东西要提示）。
// 纯函数，零 IO。
import type { SavedAccount } from "@sigla/account";
import { normalizeAddress, type Address } from "@sigla/shared-kernel";
import type { LocalWalletView } from "@sigla/wallet";

export type ResetItemKind = "seedWallet" | "importedKey";

/** `cloud` = 已云备份 · `manual` = 只手抄备份 · `risk` = 重置后永久丢失。 */
export type ResetItemState = "cloud" | "manual" | "risk";

export type ResetItemAction = "backUp";

export interface ResetItem {
  readonly id: string;
  readonly kind: ResetItemKind;
  /** 助记词钱包名；其余为账户展示名。 */
  readonly name: string;
  readonly state: ResetItemState;
  /** 助记词钱包挂着的已保存账户数（其余恒 0）。 */
  readonly accountCount: number;
  /** 助记词钱包默认名「Recovery phrase N」的 N（壳按 locale 渲染）；导入私钥 / 改过名 ⇒ undefined。 */
  readonly defaultNumber: number | undefined;
  readonly action: ResetItemAction | undefined;
  /** 动作的落点：`backUp` 用 vaultId（导入私钥的 vaultId = 地址）。 */
  readonly vaultId: Address | undefined;
}

export function buildResetItems(input: {
  readonly accounts: readonly SavedAccount[];
  /** wallet 的逐钱包读模型（`localWalletViewsOf()`，备份判据已算好）。 */
  readonly wallets: readonly LocalWalletView[];
  readonly displayNameOf: (account: SavedAccount) => string;
}): readonly ResetItem[] {
  const { accounts, wallets, displayNameOf } = input;
  const byCreation = [...wallets].sort((a, b) => a.wallet.createdAt - b.wallet.createdAt);

  const stateOf = (view: LocalWalletView): ResetItemState =>
    view.cloud ? "cloud" : view.backedUp ? "manual" : "risk";

  const seeds: ResetItem[] = byCreation.flatMap((view): ResetItem[] => {
    const { wallet } = view;
    return wallet.kind !== "seed"
      ? []
      : [
          {
            id: wallet.vaultId,
            kind: "seedWallet",
            name: wallet.name,
            state: stateOf(view),
            accountCount: accounts.filter(
              (account) =>
                account.source.kind === "localSeed" &&
                normalizeAddress(account.source.vaultId) === wallet.vaultId,
            ).length,
            defaultNumber: view.defaultNumber,
            action: view.backedUp ? undefined : "backUp",
            vaultId: wallet.vaultId,
          },
        ];
  });

  const imported: ResetItem[] = byCreation.flatMap((view): ResetItem[] => {
    const { wallet } = view;
    if (wallet.kind !== "importedKey") return [];
    const account = accounts.find(
      (candidate) =>
        candidate.source.kind === "importedKey" &&
        normalizeAddress(candidate.source.vaultId) === wallet.vaultId,
    );
    return [
      {
        id: wallet.vaultId,
        kind: "importedKey",
        name: account === undefined ? wallet.vaultId : displayNameOf(account),
        state: stateOf(view),
        accountCount: 0,
        defaultNumber: undefined,
        action: view.backedUp ? undefined : "backUp",
        vaultId: wallet.vaultId,
      },
    ];
  });

  return [...seeds, ...imported];
}

/** 重置后会永久丢失的项数（驱动「N not backed up」标签与勾选文案分流）。 */
export function countResetRisks(items: readonly ResetItem[]): number {
  return items.filter((item) => item.state === "risk").length;
}
