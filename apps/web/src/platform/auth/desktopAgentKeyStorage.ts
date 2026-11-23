import { bytesToHex, hexToBytes } from "viem";

import type { AgentKeyRecord, RemovableAgentKeyStorage } from "@sigla/account";
import { createEncryptedAgentKey, decryptAgentPrivateKeyWith } from "@sigla/account/shell";
import type { DesktopAgentKeyVault } from "@sigla/desktop-bridge";

/**
 * 桌面壳的 agent key 持久层（ADR-0210 §4）：私钥经 preload IPC 交 main 进程，`safeStorage`（Keychain / DPAPI）加密后落盘
 * userData；IndexedDB 不留任何记录。
 *
 * 渲染层内存里仍是与 web 同形的 `AgentKeyRecord`（AES-GCM 包裹、不可导出的 `CryptoKey`），account context 无感：
 * - 落盘：解开包裹拿明文交 main，随即清零本地字节；
 * - 读回：main 解密给出明文，立刻重新包成内存 record（`createEncryptedAgentKey` 包完即清零明文）。
 *
 * 与 web adapter 的差别：读失败不回落内存（`safeStorage` 不可用就响亮报错，不假装没有 key）；新建/替换必须 main
 * 落盘成功才返回，否则抛——刷新即丢的 key 不能交 approveAgent。
 */
export function createDesktopAgentKeyStorageWith(
  vault: DesktopAgentKeyVault,
  crypto: Crypto = globalThis.crypto,
): RemovableAgentKeyStorage {
  const memory = new Map<string, AgentKeyRecord>();
  // 同一槽位的读改写串行（等价 IndexedDB `update` 的原子性）；单窗口 ⇒ 渲染层只有这一个写者。
  const queues = new Map<string, Promise<unknown>>();

  function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(key) ?? Promise.resolve()).then(task, task);
    queues.set(
      key,
      run.catch(() => undefined),
    );
    return run;
  }

  async function load(key: string): Promise<AgentKeyRecord | undefined> {
    const cached = memory.get(key);
    if (cached) return cached;
    const privateKey = await vault.get(key);
    if (privateKey === null) return undefined;
    const record = await createEncryptedAgentKey(crypto, () =>
      hexToBytes(privateKey as `0x${string}`),
    );
    memory.set(key, record);
    return record;
  }

  async function persist(key: string, record: AgentKeyRecord): Promise<void> {
    const privateKey = await decryptAgentPrivateKeyWith(record, crypto);
    try {
      await vault.set(key, bytesToHex(privateKey));
    } finally {
      privateKey.fill(0);
    }
    memory.set(key, record);
  }

  return {
    get: (key) => serialized(key, () => load(key)),
    update: (key, updater) =>
      serialized(key, async () => {
        const existing = await load(key);
        const selected = updater(existing);
        if (selected !== existing) await persist(key, selected);
        return selected;
      }),
    remove: (key) =>
      serialized(key, async () => {
        memory.delete(key);
        await vault.delete(key);
      }),
  };
}
