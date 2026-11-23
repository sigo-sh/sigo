/**
 * 本地钱包投影（两壳共用，经 `/shell`；谓词 / 计数在 domain 与 application）：备份状态、派生账户草稿、
 * 云清单计数。入参还没读到（undefined）时给兜底值，壳只渲染与本地化。
 */
import type { Address } from "@sigla/shared-kernel";

import {
  deriveRejection,
  hasCloudBackup,
  hasManualBackup,
  isBackedUp,
  LOCAL_WALLET_ACCOUNT_LIMIT,
  nextDerivationIndex,
  walletAddresses,
  type LocalWallet,
  type SeedWallet,
} from "../domain/localWallet";
import { localWalletViewOf, type LocalWalletView } from "../domain/localWalletView";
import { cloudOnlyBackupCount, restorableBackupCount } from "./localWalletCommands";
import type { CloudBackupListing } from "./ports";

export interface WalletBackupStatus {
  /** 至少一条备份腿（收款硬门判据）。 */
  readonly backedUp: boolean;
  /** 手抄已验证。 */
  readonly manual: boolean;
  /** 云端有备份。 */
  readonly cloud: boolean;
}

const NO_BACKUP: WalletBackupStatus = { backedUp: false, manual: false, cloud: false };

/** 单个钱包的备份状态（备份屏 / 助记词详情屏）；钱包未读到 / 不在本机 ⇒ 全 false。 */
export function walletBackupStatusOf(wallet: LocalWallet | undefined): WalletBackupStatus {
  if (wallet === undefined) return NO_BACKUP;
  return {
    backedUp: isBackedUp(wallet),
    manual: hasManualBackup(wallet),
    cloud: hasCloudBackup(wallet),
  };
}

/**
 * 逐钱包读模型（备份总览 / 重置清单 / 关云影响 / 助记词名共用）：备份判据、关云回退与默认名序号已算好；
 * 还在读（undefined）⇒ undefined。
 */
export function localWalletViewsOf<W extends LocalWallet>(
  wallets: readonly W[] | undefined,
): readonly LocalWalletView<W>[] | undefined {
  return wallets?.map((wallet) => localWalletViewOf(wallet));
}

/** 本机钱包里是否有任何一个带云备份（云备份对账据此决定要不要盯）；还在读（undefined）⇒ false。 */
export function hasCloudBackedWallet(wallets: readonly LocalWallet[] | undefined): boolean {
  return wallets?.some(hasCloudBackup) ?? false;
}

export interface DerivedAccountDraft {
  /** 将要派生的索引（与命令缺省命名同一份规则）；无助记词 ⇒ undefined。 */
  readonly nextIndex: number | undefined;
  /** 该助记词已派生满额。 */
  readonly full: boolean;
  /** 每个助记词可派生的账户上限。 */
  readonly limit: number;
}

/** 新建账户页：所选助记词的下一个派生索引与满额判定。 */
export function derivedAccountDraftOf(phrase: SeedWallet | undefined): DerivedAccountDraft {
  return {
    nextIndex: phrase === undefined ? undefined : nextDerivationIndex(phrase),
    full: phrase !== undefined && deriveRejection(phrase) === "accountLimitReached",
    limit: LOCAL_WALLET_ACCOUNT_LIMIT,
  };
}

/** 钱包名下的全部地址（删除确认列出受影响账户）；钱包未读到 / 不在本机 ⇒ 空。 */
export function walletAddressesOf(wallet: LocalWallet | undefined): readonly Address[] {
  return wallet === undefined ? [] : walletAddresses(wallet);
}

/** 云清单里可恢复的本地钱包数（助记词 + 导入私钥，首次使用 sheet 据此分流）；清单未读到 ⇒ undefined。 */
export function restorableBackupCountOf(
  listing: CloudBackupListing | undefined,
): number | undefined {
  return listing === undefined ? undefined : restorableBackupCount(listing);
}

/**
 * 重置备份口令会删掉的「只在云端」的备份数；清单或本机钱包还没读到（任一为 undefined）⇒ undefined。
 */
export function cloudOnlyBackupCountOf(
  listing: CloudBackupListing | undefined,
  localVaultIds: readonly Address[] | undefined,
): number | undefined {
  return listing === undefined || localVaultIds === undefined
    ? undefined
    : cloudOnlyBackupCount(listing, localVaultIds);
}
