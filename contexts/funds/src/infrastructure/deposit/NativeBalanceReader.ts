/**
 * NativeBalanceReader — 钱包 Arbitrum 原生 ETH 链上余额只读查询。
 *
 * embedded 自动桥的 gas 充足性判据数据源：自动签 `USDC→bridge` transfer 需 ETH 付 gas
 * （ADR-0043）。经公共 RPC（NetworkConfig.getRpcUrl）只读，与写路径（钱包自己的 provider）
 * 分离，仿 `UsdcBalanceReader`。全程 BigNumber。
 */
import BigNumber from "bignumber.js";
import { createPublicClient, http } from "viem";

import type { Address } from "@sigla/shared-kernel";

/** ETH 固定 18 位精度（wei → ETH）。 */
const WEI_PER_ETH = new BigNumber(10).pow(18);

/** 余额查询所需的网络配置（结构性接口；平台 runtime 的 NetworkConfig 满足）。 */
export interface NativeBalanceNetworkConfig {
  getRpcUrl(): string;
}

/** 读 `owner` 在 Arbitrum 上的原生 ETH 余额（human 单位 BigNumber）。 */
export async function readWalletNativeBalance(
  network: NativeBalanceNetworkConfig,
  owner: Address,
): Promise<BigNumber> {
  const client = createPublicClient({ transport: http(network.getRpcUrl()) });
  const wei = await client.getBalance({ address: owner });
  return new BigNumber(wei.toString()).dividedBy(WEI_PER_ETH);
}
