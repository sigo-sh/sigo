/**
 * ensureViemChain — 确保 viem `WalletClient` 背后的钱包处在目标链（中性原语，不认识任何 venue）。
 *
 * **为什么需要**：有活动链的钱包（MetaMask 等）签 EIP-712 时**强制「签名域链 == 当前活动链」**——域链是
 * 137、钱包停在别的链 → `Provided chainId "137" must match the active chainId "…"` 直接拒。故任何要签
 * 特定链 typed-data 的写路径，交出 walletClient 给 SDK **之前**必须先切到那条链。
 *
 * **add-then-switch**：先 `switchChain`；撞 EIP-3085「链未添加」（4902）→ `addChain`（链参数 / RPC /
 * 浏览器全从 viem 的 `Chain` 对象来，不手挑 RPC）再 `switchChain`。都失败 → `ChainSwitchError`。
 *
 * **app 内签名器无需切**：app 托管钱包无「活动网络」概念、签任意链——由调用方按
 * `needsChainSwitch(wallet)`（`walletCapabilities`）决定是否调本函数（本函数保持中性、不认识钱包类型）。
 *
 * 与 account 既有 `walletSigner.ensureSigningChain` / `funds` `DepositExecutor.ensureChain` 同族，但用
 * viem 自带 `switchChain`/`addChain` action（幂等、含 add 回退），是最佳实践形态。React-free。
 */
import type { Chain, WalletClient } from "viem";

import { ChainSwitchError } from "../domain/walletError";

/** EIP-3085：钱包未添加该链（`wallet_switchEthereumChain` 返 4902）。宽松判 code + message。 */
function isChainNotAdded(error: unknown): boolean {
  const err = error as { code?: number; cause?: { code?: number }; message?: string } | undefined;
  if (err?.code === 4902 || err?.cause?.code === 4902) return true;
  return /Unrecognized chain|not been added|wallet_addEthereumChain/i.test(
    String(err?.message ?? ""),
  );
}

/**
 * 已在目标链 → no-op；否则 switch，撞「未添加」→ add 再 switch。失败一律裹成 `ChainSwitchError`。
 */
export async function ensureViemChain(
  walletClient: WalletClient,
  chain: Chain,
  onSwitching?: () => void,
): Promise<void> {
  if ((await walletClient.getChainId()) === chain.id) return;
  onSwitching?.();
  try {
    await walletClient.switchChain({ id: chain.id });
  } catch (error) {
    if (!isChainNotAdded(error)) throw new ChainSwitchError(chain.id, { cause: error });
    try {
      await walletClient.addChain({ chain });
      await walletClient.switchChain({ id: chain.id });
    } catch (addError) {
      throw new ChainSwitchError(chain.id, { cause: addError });
    }
  }
  // 切完回读确认：钱包可能 resolve 了 switch 却没真切（或被用户马上切回），不回读就把交易发错链。
  let actual: number;
  try {
    actual = await walletClient.getChainId();
  } catch (error) {
    throw new ChainSwitchError(chain.id, { cause: error });
  }
  if (actual !== chain.id) {
    throw new ChainSwitchError(chain.id, {
      cause: new Error(`Wallet reports chain ${actual} after switching to ${chain.id}`),
    });
  }
}
