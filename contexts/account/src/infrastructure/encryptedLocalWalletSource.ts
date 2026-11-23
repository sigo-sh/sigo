import { bytesToHex, numberToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import type { EthereumProviderLike, SessionWallet } from "../application/authPorts";
import { decryptAgentPrivateKeyWith, type AgentKeyRecord } from "./localAgentKey";

export interface EncryptedLocalWalletSourceOptions {
  readonly chainId?: number;
  readonly crypto?: Crypto;
}

/**
 * AES 包裹只减少 IndexedDB 被动读取面；能执行任意 JS 的主动 XSS 仍可借本 provider 签名，
 * 甚至在 decrypt 期间截获明文。这里仅保证 address 路径不解密，且签名后不保留额外明文引用。
 */
export function createEncryptedLocalWalletSource(
  record: AgentKeyRecord,
  options: EncryptedLocalWalletSourceOptions = {},
): SessionWallet {
  const crypto = options.crypto ?? globalThis.crypto;
  let chainId = options.chainId ?? 1;
  const provider: EthereumProviderLike = {
    async request({ method, params }) {
      if (method === "eth_signTypedData_v4") {
        const privateKey = await decryptAgentPrivateKeyWith(record, crypto);
        try {
          const raw: unknown = Array.isArray(params) ? params[1] : undefined;
          const typedData: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
          return privateKeyToAccount(bytesToHex(privateKey)).signTypedData(
            typedData as Parameters<ReturnType<typeof privateKeyToAccount>["signTypedData"]>[0],
          );
        } finally {
          privateKey.fill(0);
        }
      }
      if (method === "eth_accounts" || method === "eth_requestAccounts") {
        return [record.address];
      }
      if (method === "eth_chainId") {
        return numberToHex(chainId);
      }
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") {
        const target: unknown = Array.isArray(params) ? params[0] : undefined;
        const raw = (target as { chainId?: unknown } | undefined)?.chainId;
        if (typeof raw === "string") chainId = Number.parseInt(raw, 16);
        return null;
      }
      throw new Error(`EncryptedLocalWalletSource: unsupported method ${method}`);
    },
  };

  return {
    address: record.address,
    custody: "local",
    label: "Local",
    getEthereumProvider: () => Promise.resolve(provider),
    switchChain: (nextChainId: number) => {
      chainId = nextChainId;
      return Promise.resolve();
    },
  };
}
