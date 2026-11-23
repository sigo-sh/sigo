// mobile 壳唯一的密钥金库实例（ADR-0177）：原生模块经 `createNativeKeyVault` 适配成 wallet 的 `KeyVault` port，
// 再派生 account 要的金库 master 交易链端口与 agent 槽位索引（本机 KV，只存地址）。
// 系统认证面文案按调用时的语言取（getter），不在模块求值期冻结。
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { AgentKeyIndex, VaultTransactionGateway } from "@sigla/account";
import { createViemVaultTransactionGateway } from "@sigla/account/shell";

import {
  createNativeKeyVault,
  type KeyVaultAuthReasons,
} from "../../../modules/sigla-key-vault/src";
import { platformRuntime } from "../../boot/platformRuntime";
import { kvStore } from "../storage/kvStore";

const reasons: KeyVaultAuthReasons = {
  get deriveAccount() {
    return i18n._(msg`Add an account to your wallet`);
  },
  get remove() {
    return i18n._(msg`Remove this key from this device`);
  },
  get destroyAll() {
    return i18n._(msg`Reset this wallet and remove all wallets from this device`);
  },
  get destroyWallet() {
    return i18n._(msg`Delete this wallet from this device`);
  },
  get createCloudBackup() {
    return i18n._(msg`Unlock your wallet to back it up`);
  },
};

export const { keyVault, deviceSecurity } = createNativeKeyVault(reasons);

/**
 * 金库 master 的交易链端口（确认前读 nonce / gas / fee，签后广播）：Arbitrum（CCTP / Legacy 桥）与 HyperEVM 各用当前网络的公共 RPC；
 * 其余链没有入金路线，不给 RPC（白名单在原生侧本就拒签）。按调用时的网络取，网络切换后自然换链。
 */
export const vaultTransactionGateway: VaultTransactionGateway = createViemVaultTransactionGateway(
  (chainId) => {
    if (chainId === platformRuntime.network.getChainId())
      return platformRuntime.network.getRpcUrl();
    if (chainId === platformRuntime.network.getHyperEvmChainId())
      return platformRuntime.network.getHyperEvmRpcUrl();
    return null;
  },
);

/** agent 槽位索引：`sigla.agentKey.<network>.<master>` → agent 地址（非秘密，key 本身在金库静默档）。 */
export const agentKeyIndex: AgentKeyIndex = {
  get: (key) => kvStore.getItem(key),
  set: (key, address) => kvStore.setItem(key, address),
  remove: async (key) => {
    await kvStore.removeItem(key);
  },
};
