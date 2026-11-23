/**
 * `VaultTransactionGateway` 的 viem 实现：按链 id 取公共 JSON-RPC，确认前读 pending nonce、估 gas 与 EIP-1559 fee，
 * 广播金库签好的交易。只读 + 广播，不持任何 key。RPC 地址由组合根按网络注入（`NetworkConfig`）。React-free。
 */
import { createPublicClient, http, type PublicClient } from "viem";

import type { VaultTransactionGateway } from "./vaultMasterWallet";

/** gas 估算的余量：估算基于当前状态，打包时状态可能变；原生白名单另有 1M 上限兜底。 */
const GAS_HEADROOM_NUMERATOR = 6n;
const GAS_HEADROOM_DENOMINATOR = 5n;

export function createViemVaultTransactionGateway(
  rpcUrlFor: (chainId: number) => string | null,
): VaultTransactionGateway {
  const clients = new Map<number, PublicClient>();
  function clientFor(chainId: number): PublicClient {
    const cached = clients.get(chainId);
    if (cached) return cached;
    const url = rpcUrlFor(chainId);
    if (url === null) throw new Error(`VaultTransactionGateway: no RPC for chain ${chainId}`);
    const client = createPublicClient({ transport: http(url) });
    clients.set(chainId, client);
    return client;
  }

  return {
    async readSenderState(chainId, from) {
      const client = clientFor(chainId);
      const [nonce, fees] = await Promise.all([
        client.getTransactionCount({ address: from, blockTag: "pending" }),
        client.estimateFeesPerGas({ chain: null, type: "eip1559" }),
      ]);
      return {
        nonce,
        maxFeePerGas: fees.maxFeePerGas,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      };
    },
    async estimateGas(chainId, call) {
      const estimated = await clientFor(chainId).estimateGas({
        account: call.from,
        to: call.to,
        value: call.value,
        data: call.data,
      });
      return (estimated * GAS_HEADROOM_NUMERATOR) / GAS_HEADROOM_DENOMINATOR;
    },
    broadcast: (chainId, rawTransaction) =>
      clientFor(chainId).sendRawTransaction({ serializedTransaction: rawTransaction }),
  };
}
