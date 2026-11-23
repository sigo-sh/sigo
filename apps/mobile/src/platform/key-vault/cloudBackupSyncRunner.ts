// 云备份静默同步的协调件（ADR-0183 决策 3 / 4，SIGLA-1551）：合并并发请求、发布同步状态（首页提醒 / 备份屏风险条目）、
// 秘密传上去后提示一次。快照取在账户切换命令的本地钱包编排之外（SIGLA-1564），故依赖 `accountSwitch`——与本地钱包命令单例
// `localWallets` 分开放，免得两者互相 import。
import { useSyncExternalStore } from "react";
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { cloudBackupAccounts } from "@sigla/account/shell";
import type { CloudBackupQueueEntry } from "@sigla/wallet";

import { accountSwitcher } from "../auth/accountSwitch";
import { savedAccountRegistry } from "../auth/activeAccountStore";
import { notify } from "../feedback/feedback";
import { localWalletCommands } from "./localWallets";

/** 静默同步此刻的状态（首页提醒 / Backup & recovery 风险条目据此判）；本次启动还没同步过 = 空。 */
export interface CloudBackupSyncStatus {
  /** 还在本机待上传队列里的条目。 */
  readonly pending: readonly CloudBackupQueueEntry[];
  /** 连续多次同步队列都没清空（持续失败）。 */
  readonly stalled: boolean;
}

const SYNC_IDLE: CloudBackupSyncStatus = { pending: [], stalled: false };
const syncListeners = new Set<() => void>();
let syncStatus: CloudBackupSyncStatus = SYNC_IDLE;
let syncing: Promise<void> | undefined;
let syncAgain = false;

function setSyncStatus(next: CloudBackupSyncStatus): void {
  // 空闲到空闲不换引用：订阅者不白渲染
  if (next.pending.length === 0 && !next.stalled && syncStatus === SYNC_IDLE) return;
  syncStatus = next.pending.length === 0 && !next.stalled ? SYNC_IDLE : next;
  for (const listener of syncListeners) listener();
}

function subscribeSync(listener: () => void): () => void {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

/** 静默同步的状态（SIGLA-1551）。 */
export function useCloudBackupSyncStatus(): CloudBackupSyncStatus {
  return useSyncExternalStore(subscribeSync, () => syncStatus);
}

async function syncOnce(): Promise<void> {
  // 账户名 / 隐藏状态取本地钱包命令编排完那一刻的已保存账户列表：金库元数据先落盘、账户后入列，中途取快照会把还没入列的
  // 账户当成无名可见，把云端元数据错封一遍再改回来（SIGLA-1564）
  const result = await accountSwitcher.whenLocalCommandsSettled(() =>
    localWalletCommands.syncCloudBackup(
      cloudBackupAccounts(savedAccountRegistry.snapshot().accounts),
    ),
  );
  if (!result.ok) {
    setSyncStatus(SYNC_IDLE);
    return;
  }
  setSyncStatus({ pending: result.pending, stalled: result.stalled });
  if (result.backedUp.length > 0) notify(i18n._(msg`Added to iCloud backup`), "success");
}

/**
 * 静默同步一次（ADR-0183 决策 3 / 4，SIGLA-1551）：开关开着时把变了的元数据排进上传队列，再上传整个队列；新建 /
 * 导入的秘密传上去即记云备份腿（收款随之解锁）并提示「Added to iCloud backup」。不读秘密、不弹认证。开关关着什么都不做。
 * 在途时再被叫到 ⇒ 这一轮结束后再跑一轮（期间的改动不丢），并发调用合并。失败不抛：没传成的留在队列，状态里报出。
 */
export function requestCloudBackupSync(): Promise<void> {
  if (syncing) {
    syncAgain = true;
    return syncing;
  }
  syncing = (async () => {
    do {
      syncAgain = false;
      try {
        await syncOnce();
      } catch {
        // 金库 / 存储的意外失败：队列还在，下次触发再试
      }
    } while (syncAgain);
  })().finally(() => {
    syncing = undefined;
  });
  return syncing;
}
