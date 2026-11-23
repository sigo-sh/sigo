// mobile 壳唯一的本地钱包命令实例（ADR-0177，SIGLA-1483）：密钥金库 + KV 元数据仓储 + 设备安全门装配成 wallet 的
// `LocalWalletCommands`，并发布元数据快照（钱包 + 云备份开关）供收款硬门 / 备份屏订阅。改钱包一律经命令（唯一编排点），本模块不另开写口。
import { useSyncExternalStore } from "react";
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { CloudBackupSettings, LocalWallet } from "@sigla/wallet";
import { createLocalWalletCommands } from "@sigla/wallet/shell";

import { SiglaKeyVault, type BackupSession } from "../../../modules/sigla-key-vault/src";
import { deviceSecurity, keyVault } from "./keyVault";
import { createLocalWalletStorage } from "./localWalletStorage";

const listeners = new Set<() => void>();
/** `undefined` = 还没读回（收款硬门据此判 pending）。 */
let snapshot: readonly LocalWallet[] | undefined;
let settings: CloudBackupSettings | undefined;
let generation = 0;
let loading = false;

function emit(): void {
  for (const listener of listeners) listener();
}

const repository = createLocalWalletStorage(undefined, () => {
  void refresh().catch(() => undefined);
});

async function refresh(): Promise<void> {
  const current = (generation += 1);
  loading = true;
  try {
    const [next, nextSettings] = await Promise.all([
      repository.list(),
      repository.cloudBackupSettings(),
    ]);
    // 并发刷新只认最后一次发起的读，旧读晚到不覆盖新快照。
    if (current !== generation) return;
    snapshot = next;
    settings = nextSettings;
    emit();
  } finally {
    if (current === generation) loading = false;
  }
}

export const localWalletCommands = createLocalWalletCommands({
  keyVault,
  repository,
  deviceSecurity,
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // 首读失败不永久卡在 pending：快照仍空、且没有在途读时，每个新订阅者都再试一次。
  if (snapshot === undefined && !loading) void refresh().catch(() => undefined);
  return () => {
    listeners.delete(listener);
  };
}

/** 本机全部本地钱包的元数据快照；`undefined` = 还在读。 */
export function useLocalWallets(): readonly LocalWallet[] | undefined {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** App 级云备份开关的本机状态；`undefined` = 还在读。 */
export function useCloudBackupSettings(): CloudBackupSettings | undefined {
  return useSyncExternalStore(subscribe, () => settings);
}

/** 开一段手抄备份会话（读 seed 过一次 user presence）。系统认证面文案按当前语言取。 */
export function beginBackupSession(vaultId: string): Promise<BackupSession> {
  return SiglaKeyVault.beginBackupSession(
    vaultId,
    i18n._(msg`Unlock your recovery phrase to back it up`),
  );
}

/** 开一段私钥展示会话（读确认档 key 过一次 user presence）：导入私钥的手抄备份 / 单账户私钥导出（SIGLA-1485）。 */
export function beginKeyExportSession(address: string): Promise<BackupSession> {
  return SiglaKeyVault.beginKeyExportSession(address, i18n._(msg`Unlock your private key`));
}

/** 把导出会话里的私钥写进剪贴板（ADR-0213，原生侧完成、私钥不进 JS；剪贴板 60 秒后清）。 */
export function copyExportedPrivateKey(sessionId: string): Promise<void> {
  return SiglaKeyVault.copyKeyExportSession(sessionId);
}

export function endBackupSession(sessionId: string): Promise<void> {
  return SiglaKeyVault.endBackupSession(sessionId);
}

let reconciling: Promise<readonly LocalWallet[]> | undefined;

/**
 * 核对云端清单（SIGLA-1486）：回退已丢失云备份的钱包，返回本次被回退的钱包。读不到 / 不可用 ⇒ 空（什么都不回退）。
 * 并发调用合并成一次（前台恢复与备份屏同时触发时只读一次云端）。
 */
export function reconcileCloudBackups(): Promise<readonly LocalWallet[]> {
  reconciling ??= localWalletCommands
    .reconcileCloudBackups()
    .then((result) => (result.ok ? result.lost : []))
    .catch(() => [])
    .finally(() => {
      reconciling = undefined;
    });
  return reconciling;
}
