// 云备份静默同步的根部常驻件（ADR-0183 决策 3 / 4，SIGLA-1551）：开关开着时，本地钱包或已保存账户一变（新建 / 导入 / 派生 /
// 改助记词名 / 改账户名 / 隐藏 / ）、回到前台、网络恢复，都触发一次静默同步——变了的元数据重封排队，再上传整个
// 待上传队列（含新建 / 导入时原生封好的秘密）。不读秘密、不弹认证；上传结果的提示与首页提醒归 `requestCloudBackupSync` 的状态。
import { useEffect } from "react";
import { onlineManager } from "@tanstack/react-query";

import type { SavedAccount } from "@sigla/account";
import type { LocalWallet } from "@sigla/wallet";

import { useSavedAccounts } from "../auth/useActiveSavedAccount";
import { useIsAppActive } from "../navigation/appForeground";
import { requestCloudBackupSync } from "./cloudBackupSyncRunner";
import { useCloudBackupSettings, useLocalWallets } from "./localWallets";

/**
 * 同步看的那部分内容（钱包集合与派生索引、助记词名、账户名、隐藏、来源）。快照每次写盘都换引用、备份状态也会随上传变，
 * 按引用触发会让「同步写盘 → 新快照 → 再同步」空转；按内容触发只在真的有东西要传时才跑。
 */
function syncContentKey(
  wallets: readonly LocalWallet[] | undefined,
  accounts: readonly SavedAccount[],
): string {
  return JSON.stringify([
    wallets?.map((wallet) => [
      wallet.vaultId,
      wallet.kind === "seed" ? wallet.name : null,
      wallet.kind === "seed" ? wallet.accounts.map((account) => account.index) : null,
    ]),
    accounts.map((account) => [
      account.address,
      account.source.kind,
      account.nickname ?? null,
      account.hidden,
    ]),
  ]);
}

export function CloudBackupSync() {
  const enabled = useCloudBackupSettings()?.enabled === true;
  const wallets = useLocalWallets();
  const { accounts } = useSavedAccounts();
  const active = useIsAppActive();
  const contentKey = syncContentKey(wallets, accounts);

  // 同步外部系统（云端）：开关打开、回到前台、要同步的内容变了，各跑一次（在途时合并成「跑完再跑一轮」）。
  useEffect(() => {
    if (!enabled || !active) return;
    void requestCloudBackupSync();
  }, [enabled, active, contentKey]);

  // 网络恢复时补传（iCloud 写本地容器离线也成功，这条主要接住 Drive 离线与 iCloud 账户 / 空间的恢复）。
  useEffect(() => {
    if (!enabled || !active) return;
    return onlineManager.subscribe((online) => {
      if (online) void requestCloudBackupSync();
    });
  }, [enabled, active]);

  return null;
}
