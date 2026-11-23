/**
 * wallet 密钥金库里的一把静默档 key → `SessionWallet`（ADR-0177）：agent 代签交易 action，不弹认证、无确认面。
 * master（确认档）走 `createVaultMasterWallet`——确认档 key 在金库单签入口一律被拒，两条路径不共用签名面。
 *
 * 签名面：`eth_signTypedData_v4` 把**完整** typed data 交给金库自己编码哈希（JS 不传 digest）。只签不发：没有
 * `eth_sendTransaction`。accounts / `eth_chainId` / 切链按本地签名器如实模拟（金库无活动网络概念）。React-free。
 */
import type { Address } from "@sigla/shared-kernel";
import type { KeyVault } from "@sigla/wallet";

import type { EthereumProviderLike, SessionWallet } from "../../application/authPorts";
import type { WalletCustody } from "../../domain/walletCapabilities";
import { answerChainRequest, parseTypedDataParams, type VaultChainState } from "./vaultProvider";

export interface VaultSessionWalletOptions {
  readonly custody: Extract<WalletCustody, "local">;
  readonly label: string;
  /** provider 初始报告的链 id；金库签任意链域，切链恒成功并记住。 */
  readonly chainId: number;
}

export function createVaultSessionWallet(
  keyVault: KeyVault,
  address: Address,
  options: VaultSessionWalletOptions,
): SessionWallet {
  const chain: VaultChainState = { chainId: options.chainId };
  const provider: EthereumProviderLike = {
    async request({ method, params }) {
      if (method === "eth_signTypedData_v4") {
        return keyVault.signTypedData(address, parseTypedDataParams(params));
      }
      const answered = answerChainRequest(method, params, address, chain);
      if (answered) return answered.result;
      throw new Error(`VaultSessionWallet: unsupported method ${method}`);
    },
  };
  return {
    address,
    custody: options.custody,
    label: options.label,
    getEthereumProvider: () => Promise.resolve(provider),
    switchChain: (next) => {
      chain.chainId = next;
      return Promise.resolve();
    },
  };
}
