import { hexToBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { createEncryptedLocalWalletSource } from "./encryptedLocalWalletSource";
import {
  loadOrCreateAgentKeyWith,
  type AgentKeyRecord,
  type AgentKeyStorage,
} from "./localAgentKey";

const PRIVATE_KEY = `0x${"3".repeat(64)}` as const;
const TYPED_DATA = {
  domain: {
    name: "Exchange",
    version: "1",
    chainId: 42161,
    verifyingContract: "0x0000000000000000000000000000000000000000",
  },
  types: { Agent: [{ name: "source", type: "string" }] },
  primaryType: "Agent",
  message: { source: "a" },
} as const;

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

describe("createEncryptedLocalWalletSource", () => {
  it("读取 address 不解密，只有签名期间才临时解密私钥", async () => {
    const record = await loadOrCreateAgentKeyWith({
      storage: createMemoryStorage(),
      storageKey: "agent",
      generatePrivateKey: () => hexToBytes(PRIVATE_KEY),
    });
    const decrypt = vi.spyOn(globalThis.crypto.subtle, "decrypt");
    const wallet = createEncryptedLocalWalletSource(record, { chainId: 42161 });

    expect(wallet.address).toBe(record.address);
    expect(decrypt).not.toHaveBeenCalled();

    const provider = await wallet.getEthereumProvider();
    const signature = await provider.request({
      method: "eth_signTypedData_v4",
      params: [wallet.address, JSON.stringify(TYPED_DATA)],
    });

    expect(decrypt).toHaveBeenCalledTimes(1);
    await expect(
      privateKeyToAccount(PRIVATE_KEY).signTypedData(
        TYPED_DATA as Parameters<ReturnType<typeof privateKeyToAccount>["signTypedData"]>[0],
      ),
    ).resolves.toBe(signature);
  });
});
