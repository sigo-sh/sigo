import { normalizeAddress } from "@sigla/shared-kernel";

import { createEncryptedLocalWalletSource } from "../encryptedLocalWalletSource";
import {
  loadAgentKeyWith,
  loadOrCreateAgentKeyWith,
  replaceAgentKeyWith,
  type AgentKeyRecord,
  type AgentKeyStorage,
} from "../localAgentKey";
import type { AgentKeyCustody, AgentKeyHandle } from "./persistedAgentSource";

/** 浏览器持久层：在原子 load/update 之外还要能删（对账清死 key、失效摘除、登出清理）。 */
export interface RemovableAgentKeyStorage extends AgentKeyStorage {
  readonly remove: (key: string) => Promise<void>;
}

export interface WebCryptoAgentKeyCustodyOptions {
  readonly storage: RemovableAgentKeyStorage;
  readonly storageKey: string;
  readonly chainId: number;
  readonly crypto?: Crypto;
  /** 测试 seam；生产装配绝不传入，随机源固定走 viem generatePrivateKey。 */
  readonly generatePrivateKey?: () => Uint8Array;
}

/**
 * WebCrypto 包裹的 IndexedDB 托管：私钥 AES-GCM 加密，包裹密钥是不可导出的 `CryptoKey`，
 * 仅由 SessionWallet 在签名时解密（配对电脑设备 agent，ADR-0207 §5）。
 */
export function createWebCryptoAgentKeyCustody({
  storage,
  storageKey,
  chainId,
  crypto,
  generatePrivateKey,
}: WebCryptoAgentKeyCustodyOptions): AgentKeyCustody {
  const cryptoOptions = {
    ...(crypto ? { crypto } : {}),
    ...(generatePrivateKey ? { generatePrivateKey } : {}),
  };
  const walletOptions = { chainId, ...(crypto ? { crypto } : {}) };
  const toHandle = (record: AgentKeyRecord): AgentKeyHandle => ({
    address: record.address,
    wallet: createEncryptedLocalWalletSource(record, walletOptions),
  });
  return {
    async load() {
      const record = await loadAgentKeyWith(storage, storageKey);
      return record ? toHandle(record) : undefined;
    },
    loadOrCreate: async () =>
      toHandle(await loadOrCreateAgentKeyWith({ storage, storageKey, ...cryptoOptions })),
    replace: async (previousAddress) =>
      toHandle(
        await replaceAgentKeyWith({ storage, storageKey, previousAddress, ...cryptoOptions }),
      ),
    async remove(expected) {
      const record = await loadAgentKeyWith(storage, storageKey);
      if (record && normalizeAddress(record.address) !== normalizeAddress(expected)) return;
      await storage.remove(storageKey);
    },
  };
}
