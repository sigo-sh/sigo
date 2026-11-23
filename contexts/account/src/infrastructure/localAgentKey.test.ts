import { hexToBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";

import {
  isAgentKeyRecord,
  loadOrCreateAgentKeyWith,
  replaceAgentKeyWith,
  type AgentKeyRecord,
  type AgentKeyStorage,
} from "./localAgentKey";

const PRIVATE_KEY = `0x${"1".repeat(64)}` as const;
const OTHER_PRIVATE_KEY = `0x${"2".repeat(64)}` as const;

function createMemoryStorage(): AgentKeyStorage {
  let record: AgentKeyRecord | undefined;
  return {
    get: () => Promise.resolve(record),
    update: (_key, updater) => {
      record = updater(record);
      return Promise.resolve(record);
    },
  };
}

describe("loadOrCreateAgentKeyWith", () => {
  it("损坏记录不会让运行时 guard 抛错或被误判为有效", () => {
    expect(
      isAgentKeyRecord({
        version: 1,
        address: privateKeyToAccount(PRIVATE_KEY).address,
        ciphertext: new Uint8Array(48),
        iv: new Uint8Array(12),
        wrappingKey: { algorithm: { name: "AES-GCM" }, extractable: false },
      }),
    ).toBe(false);
  });

  it("首次创建时只持久化 AES-GCM 密文与 non-extractable 包装 key", async () => {
    const record = await loadOrCreateAgentKeyWith({
      storage: createMemoryStorage(),
      storageKey: "sigla.agentKey.testnet.0xmaster",
      crypto: globalThis.crypto,
      generatePrivateKey: () => hexToBytes(PRIVATE_KEY),
    });

    expect(record.address.toLowerCase()).toBe(
      privateKeyToAccount(PRIVATE_KEY).address.toLowerCase(),
    );
    expect(record.wrappingKey.extractable).toBe(false);
    expect(record.wrappingKey.algorithm.name).toBe("AES-GCM");
    expect(record.ciphertext).toBeInstanceOf(Uint8Array);
    expect(record.iv).toBeInstanceOf(Uint8Array);
    expect(record).not.toHaveProperty("privateKey");
  });

  it("并发创建时通过 storage 原子 update 收敛到同一 agent", async () => {
    const storage = createMemoryStorage();
    const storageKey = "sigla.agentKey.mainnet.0xmaster";
    const candidateAddresses = [
      privateKeyToAccount(PRIVATE_KEY).address.toLowerCase(),
      privateKeyToAccount(OTHER_PRIVATE_KEY).address.toLowerCase(),
    ];
    const [first, second] = await Promise.all([
      loadOrCreateAgentKeyWith({
        storage,
        storageKey,
        generatePrivateKey: () => hexToBytes(PRIVATE_KEY),
      }),
      loadOrCreateAgentKeyWith({
        storage,
        storageKey,
        generatePrivateKey: () => hexToBytes(OTHER_PRIVATE_KEY),
      }),
    ]);
    const persisted = await storage.get(storageKey);

    expect(first.address).toBe(second.address);
    expect(candidateAddresses).toContain(first.address.toLowerCase());
    expect(persisted?.address.toLowerCase()).toBe(first.address.toLowerCase());
  });

  it("并发替换同一旧地址时只采用第一把新 key，禁止已注销地址复用", async () => {
    const storage = createMemoryStorage();
    const previous = await loadOrCreateAgentKeyWith({
      storage,
      storageKey: "agent",
      generatePrivateKey: () => hexToBytes(PRIVATE_KEY),
    });

    const [first, second] = await Promise.all([
      replaceAgentKeyWith({
        storage,
        storageKey: "agent",
        previousAddress: previous.address,
        generatePrivateKey: () => hexToBytes(OTHER_PRIVATE_KEY),
      }),
      replaceAgentKeyWith({
        storage,
        storageKey: "agent",
        previousAddress: previous.address,
        generatePrivateKey: () => hexToBytes(`0x${"4".repeat(64)}`),
      }),
    ]);

    expect(first.address).toBe(second.address);
    expect(first.address).not.toBe(previous.address);
  });
});
