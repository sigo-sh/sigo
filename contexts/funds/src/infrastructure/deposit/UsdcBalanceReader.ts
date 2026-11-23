/**
 * UsdcBalanceReader — master 钱包 Arbitrum USDC 链上余额只读查询。
 *
 * 充值 modal 的 MAX 数据源：`balanceOf(master)`，经公共 RPC（NetworkConfig.getRpcUrl）。
 * 只读不签名，与写路径（钱包自己的 provider）完全分离。
 */
import type BigNumber from "bignumber.js";
import { createPublicClient, erc20Abi, http } from "viem";

import type { Address } from "@sigla/shared-kernel";

import { fromUsdcUnits } from "../../domain/deposit/depositAmount";
import type { FundingRoute } from "../../domain/FundingRoute";

/** 读 `owner` 在 Arbitrum 上的 USDC 余额（human 单位 BigNumber）。 */
export async function readWalletUsdcBalance(
  route: FundingRoute,
  owner: Address,
): Promise<BigNumber> {
  const client = createPublicClient({ transport: http(route.balance.rpcUrl) });
  const units = await client.readContract({
    address: route.balance.tokenAddress,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [owner],
  });
  return fromUsdcUnits(units, route.balance.decimals);
}
