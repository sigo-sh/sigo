import { hexToBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { AgentKeyRecord } from "../localAgentKey";
import {
  clearDeviceAgentKeyWith,
  createDetachedDeviceAgentKey,
  createDeviceAgentSourceWith,
  deviceAgentStorageKey,
  persistDeviceAgentKeyWith,
} from "./deviceAgentSource";
import type { RemovableAgentKeyStorage } from "./webCryptoAgentKeyCustody";

const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const KEY_A = `0x${"7".repeat(64)}` as const;
const KEY_B = `0x${"8".repeat(64)}` as const;
const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

function createMemoryStorage(): RemovableAgentKeyStorage & {
  records: Map<string, AgentKeyRecord>;
} {
  const records = new Map<string, AgentKeyRecord>();
  return {
    records,
    remove: (key) => {
      records.delete(key);
      return Promise.resolve();
    },
    get: (key) => Promise.resolve(records.get(key)),
    update: (key, updater) => {
      const selected = updater(records.get(key));
      records.set(key, selected);
      return Promise.resolve(selected);
    },
  };
}

const slot = (storage: RemovableAgentKeyStorage, sessionId = "session-1") =>
  ({ storage, network: "testnet", sessionId }) as const;

describe("设备 agent（ADR-0207 §5）", () => {
  it("内存生成的 key 不落盘，兑换后才写进会话槽位", async () => {
    const storage = createMemoryStorage();
    const record = await createDetachedDeviceAgentKey({
      generatePrivateKey: () => hexToBytes(KEY_A),
    });
    expect(record.address).toBe(asAddress(privateKeyToAccount(KEY_A).address));
    expect(storage.records.size).toBe(0);

    await persistDeviceAgentKeyWith(slot(storage), record);
    expect(storage.records.get(deviceAgentStorageKey("testnet", "session-1"))).toBe(record);
  });

  it("私钥不以明文落盘：存的是 AES-GCM 密文 + 不可导出的包裹密钥", async () => {
    const record = await createDetachedDeviceAgentKey({
      generatePrivateKey: () => hexToBytes(KEY_A),
    });
    expect(record.wrappingKey.extractable).toBe(false);
    expect(record.wrappingKey.algorithm.name).toBe("AES-GCM");
    expect(Buffer.from(record.ciphertext).toString("hex")).not.toContain("7".repeat(64));
  });

  it("持久键按设备会话隔离；清除只删本会话", async () => {
    const storage = createMemoryStorage();
    await persistDeviceAgentKeyWith(
      slot(storage, "a"),
      await createDetachedDeviceAgentKey({ generatePrivateKey: () => hexToBytes(KEY_A) }),
    );
    await persistDeviceAgentKeyWith(
      slot(storage, "b"),
      await createDetachedDeviceAgentKey({ generatePrivateKey: () => hexToBytes(KEY_B) }),
    );
    await clearDeviceAgentKeyWith(slot(storage, "a"));
    expect([...storage.records.keys()]).toEqual([deviceAgentStorageKey("testnet", "b")]);
  });

  it("未入金登录：链上还没有的设备 key 启动对账不被摘掉，开启交易授权的正是它", async () => {
    const storage = createMemoryStorage();
    const record = await createDetachedDeviceAgentKey({
      generatePrivateKey: () => hexToBytes(KEY_A),
    });
    await persistDeviceAgentKeyWith(slot(storage), record);
    const source = await createDeviceAgentSourceWith({
      ...slot(storage),
      masterAddress: MASTER,
      chainId: 421614,
    });
    const context = { masterAddress: MASTER, extraAgents: [], now: NOW };
    await source.reconcileAgent?.(context);
    expect(source.selectAgent(context)?.address).toBe(record.address);
    expect(storage.records.size).toBe(1);
  });

  it("选出会话槽位里的 key；进入续期窗口后不再选它，供给换一把新的", async () => {
    const storage = createMemoryStorage();
    const record = await createDetachedDeviceAgentKey({
      generatePrivateKey: () => hexToBytes(KEY_A),
    });
    await persistDeviceAgentKeyWith(slot(storage), record);
    const source = await createDeviceAgentSourceWith({
      ...slot(storage),
      masterAddress: MASTER,
      chainId: 421614,
      generatePrivateKey: () => hexToBytes(KEY_B),
    });
    const context = (validUntil: number) => ({
      masterAddress: MASTER,
      extraAgents: [{ address: record.address, name: "sigla-abcdef", validUntil }],
      now: NOW,
    });
    expect(source.selectAgent(context(NOW + 20 * DAY))?.address).toBe(record.address);
    expect(source.selectAgent(context(NOW + 6 * DAY))).toBeNull();

    const next = await source.provisionAgent();
    expect(next.address).toBe(asAddress(privateKeyToAccount(KEY_B).address));
  });
});
