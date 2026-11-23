// @vitest-environment jsdom
import { hexToBytes } from "viem";
import { describe, expect, it, vi } from "vitest";

import type { RemovableAgentKeyStorage } from "@sigla/account";
import { createDeviceAgentSourceWith } from "@sigla/account/shell";
import { deviceAgentStorageKey } from "@sigla/account/testing";
import { asAddress, type Network } from "@sigla/shared-kernel";

import { createIndexedDbAgentKeyStorageWith, type IndexedDbKeyvalPort } from "./agentKeyStorage";

const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const SESSION = "session-1";
const PRIVATE_KEY = `0x${"5".repeat(64)}` as const;
const OTHER_PRIVATE_KEY = `0x${"6".repeat(64)}` as const;

/** 经 account 设备 agent source 驱动本 adapter（生产唯一调用方），返回绑定的 source。 */
function sourceFor(
  storage: RemovableAgentKeyStorage,
  network: Network,
  nextKey: () => `0x${string}` = () => PRIVATE_KEY,
) {
  return createDeviceAgentSourceWith({
    storage,
    network,
    sessionId: SESSION,
    masterAddress: MASTER,
    chainId: 42161,
    generatePrivateKey: () => hexToBytes(nextKey()),
  });
}

function createKeyvalPort(): IndexedDbKeyvalPort & { records: Map<string, unknown> } {
  const records = new Map<string, unknown>();
  return {
    records,
    del: (key) => {
      records.delete(key);
      return Promise.resolve();
    },
    get: (key) => Promise.resolve(records.get(key)),
    update: (key, updater) => {
      records.set(key, updater(records.get(key)));
      return Promise.resolve();
    },
  };
}

describe("createIndexedDbAgentKeyStorageWith", () => {
  it("remove 只删除指定 network + 会话的持久记录与内存副本", async () => {
    const port = createKeyvalPort();
    const storage = createIndexedDbAgentKeyStorageWith(port);
    const selectedKey = deviceAgentStorageKey("mainnet", SESSION);
    const otherKey = deviceAgentStorageKey("testnet", SESSION);
    const selected = await (await sourceFor(storage, "mainnet")).provisionAgent();
    const other = await (
      await sourceFor(storage, "testnet", () => OTHER_PRIVATE_KEY)
    ).provisionAgent();

    await storage.remove(selectedKey);

    expect(port.records.has(selectedKey)).toBe(false);
    expect(await storage.get(selectedKey)).toBeUndefined();
    expect((port.records.get(otherKey) as { address: string }).address).toBe(other.address);
    expect(selected.address).not.toBe(other.address);
  });

  it("首次读取失败后禁止创建仅存在内存的新 key", async () => {
    const storageError = new DOMException("IndexedDB unavailable", "UnknownError");
    const port: IndexedDbKeyvalPort = {
      del: vi.fn(),
      get: vi.fn().mockRejectedValue(storageError),
      update: vi.fn(),
    };
    const storage = createIndexedDbAgentKeyStorageWith(port);
    const key = deviceAgentStorageKey("mainnet", SESSION);

    const source = await sourceFor(storage, "mainnet");
    expect(await storage.get(key)).toBeUndefined();
    await expect(source.provisionAgent()).rejects.toMatchObject({
      message: "UnknownError: IndexedDB unavailable",
      cause: storageError,
    });
    expect(port.update).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });

  it("进入内存 fallback 后，显式 remove 仍重试删除持久记录", async () => {
    const port = createKeyvalPort();
    const storage = createIndexedDbAgentKeyStorageWith(port);
    const key = deviceAgentStorageKey("mainnet", SESSION);
    await (await sourceFor(storage, "mainnet")).provisionAgent();
    const record = port.records.get(key);
    port.get = vi.fn().mockRejectedValue(new Error("temporary read failure"));
    port.del = vi.fn().mockResolvedValue(undefined);
    expect(await storage.get(key)).toBe(record);

    await storage.remove(key);

    expect(port.del).toHaveBeenCalledWith(key);
    expect(await storage.get(key)).toBeUndefined();
  });

  it("替换 key 写入失败时抛错并保留已持久化的旧 record", async () => {
    const port = createKeyvalPort();
    const storage = createIndexedDbAgentKeyStorageWith(port);
    const key = deviceAgentStorageKey("testnet", SESSION);
    let nextKey: `0x${string}` = PRIVATE_KEY;
    const source = await sourceFor(storage, "testnet", () => nextKey);
    await source.provisionAgent();
    const existing = port.records.get(key);
    nextKey = OTHER_PRIVATE_KEY;
    const storageError = new DOMException("Transaction aborted", "AbortError");
    port.update = vi.fn().mockRejectedValue(storageError);

    // 已有记录时再 provision = 原子替换（replaceAgentKeyWith）。
    await expect(source.provisionAgent()).rejects.toMatchObject({
      message: "AbortError: Transaction aborted",
      cause: storageError,
    });

    expect(port.records.get(key)).toBe(existing);
    expect(await storage.get(key)).toBe(existing);
  });

  it("持久层原子 update 的结果同步进当前内存 fallback", async () => {
    const port = createKeyvalPort();
    const storage = createIndexedDbAgentKeyStorageWith(port);
    const key = deviceAgentStorageKey("testnet", SESSION);
    const { address } = await (await sourceFor(storage, "testnet")).provisionAgent();
    const record = port.records.get(key);

    expect((record as { address: string }).address).toBe(address);
    port.get = vi.fn().mockRejectedValue(new Error("later failure"));
    expect(await storage.get(key)).toBe(record);
  });
});
