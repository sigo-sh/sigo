// 云备份元数据条目的组装（ADR-0183 决策 4）：一个本地钱包的派生索引集 + 每个账户的账户名与隐藏状态 + 助记词名。非秘密，
// 但与秘密一样封装 + 签名进云端（明文头只有 `vaultId` / 种类 / 封装时间）。名字规整（去控制字符、截到 24 字）与形状校验
// 在原生 Rust 核心一份；本层只按本地钱包的账户集组记录。
// 账户名与隐藏状态归 account 的已保存账户：封装时由调用方按地址带入（`accountOf`），恢复时原样交还。
import type { Address } from "@sigla/shared-kernel";

import type { LocalWallet, LocalWalletKind } from "./localWallet";

/** 云备份元数据里的一个账户。账户名与隐藏状态归 account 的已保存账户：封装时由调用方带入、恢复时原样交还。 */
export interface BackupAccountRecord {
  readonly index: number;
  readonly name: string | undefined;
  readonly hidden: boolean;
}

/** 一个本地钱包的云备份元数据（非秘密，但同样封装 + 签名）。秘密不在这里：原生按 `vaultId` 自己读金库。 */
export interface BackupWalletRecord {
  readonly vaultId: Address;
  readonly kind: LocalWalletKind;
  /** 助记词名（只有 seed 有）。 */
  readonly walletName: string | undefined;
  /** 按派生索引升序；导入私钥恰为 index 0、不隐藏。 */
  readonly accounts: readonly BackupAccountRecord[];
}

/** 一个账户在 account 侧的非秘密状态（不在已保存账户列表里 = `undefined`：默认名、可见）。 */
export interface BackupAccountState {
  readonly name: string | undefined;
  readonly hidden: boolean;
}

/**
 * 当前钱包的元数据记录。seed 钱包按挂着的派生账户逐个记；没有任何账户挂着时记 index 0——恢复至少要把 vaultId 那个账户带回来。
 * 导入私钥恰为 index 0、不可隐藏、没有助记词名。
 */
export function backupWalletRecord(
  wallet: LocalWallet,
  accountOf: (address: Address) => BackupAccountState | undefined,
): BackupWalletRecord {
  if (wallet.kind === "importedKey") {
    return {
      vaultId: wallet.vaultId,
      kind: "importedKey",
      walletName: undefined,
      accounts: [{ index: 0, name: accountOf(wallet.vaultId)?.name, hidden: false }],
    };
  }
  const accounts =
    wallet.accounts.length > 0 ? wallet.accounts : [{ index: 0, address: wallet.vaultId }];
  return {
    vaultId: wallet.vaultId,
    kind: "seed",
    walletName: wallet.name,
    accounts: accounts.map(({ index, address }) => {
      const state = accountOf(address);
      return { index, name: state?.name, hidden: state?.hidden ?? false };
    }),
  };
}

/**
 * 静默同步的指纹（ADR-0183 决策 4）：本机排进上传队列的元数据条目，键 `wallet:<vaultId>`，
 * 值是记录本身的规整形——记录变了（派生 / 改名 / 隐藏 / 改账户名）才重封，没变不碰云端。
 */
export function backupMirror(wallets: readonly BackupWalletRecord[]): Record<string, string> {
  const mirror: Record<string, string> = {};
  for (const wallet of wallets) mirror[walletMirrorKey(wallet.vaultId)] = JSON.stringify(wallet);
  return mirror;
}

/**
 * 当前状态相对上次指纹的差：要重封元数据文件的钱包。删掉的钱包不在这里——删钱包命令自己删它的云文件（ADR-0183 决策 8）。
 */
export function diffBackupMirror(
  previous: Readonly<Record<string, string>>,
  wallets: readonly BackupWalletRecord[],
): readonly BackupWalletRecord[] {
  return wallets.filter(
    (wallet) => previous[walletMirrorKey(wallet.vaultId)] !== JSON.stringify(wallet),
  );
}

function walletMirrorKey(vaultId: Address): string {
  return `wallet:${vaultId.toLowerCase()}`;
}
