/**
 * SessionWallet 的单一切链能力。
 *
 * 调用方只用 `needsChainSwitch` 决定是否调用；本函数负责读取当前链、4902 add-then-switch，
 * 并把所有失败收敛成 `ChainSwitchError`。不设置 timeout，钱包确认等待完全交给 provider。
 */
import type { Chain } from "viem";
import { arbitrum, arbitrumSepolia, hyperEvm, hyperliquidEvmTestnet } from "viem/chains";

import type { SessionWallet } from "../application/authPorts";
import { ChainSwitchError } from "../domain/walletError";
import { ensureViemChain } from "./ensureViemChain";
import { createViemWalletClient } from "./viemWalletClient";

function resolveSupportedChain(chainId: number): Chain {
  if (chainId === arbitrum.id) return arbitrum;
  if (chainId === arbitrumSepolia.id) return arbitrumSepolia;
  if (chainId === hyperEvm.id) return hyperEvm;
  if (chainId === hyperliquidEvmTestnet.id) return hyperliquidEvmTestnet;
  throw new ChainSwitchError(chainId);
}

export async function ensureWalletChain(
  wallet: SessionWallet,
  chainId: number,
  onSwitching?: () => void,
): Promise<void> {
  const chain = resolveSupportedChain(chainId);
  try {
    const provider = await wallet.getEthereumProvider();
    const client = createViemWalletClient(provider, wallet.address, { chain });
    await ensureViemChain(client, chain, onSwitching);
  } catch (error) {
    if (error instanceof ChainSwitchError) throw error;
    throw new ChainSwitchError(chainId, { cause: error });
  }
}
