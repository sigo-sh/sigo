/**
 * Vault 存取 mutation —— TradingSigner 的 agent 钱包签 L1 action（`vaultTransfer`）。
 *
 * 签名能力与 nonce 单调源自取 Account Supplier（ADR-0108 A5：写 hook 自取签名能力，壳不转手）；
 * 写后回读由壳经 `useRefreshVaultReads` 组合。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#deposit-or-withdraw-from-a-vault
 */
import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";

import type { VaultTransferIntent } from "../../domain/Vault";
import { executeVaultTransfer } from "../../infrastructure/VaultTransferExecutor";

export function useVaultTransfer(): UseMutationResult<void, Error, VaultTransferIntent> {
  const signer = useTradingSigner();
  return useMutation<void, Error, VaultTransferIntent>({
    mutationKey: ["vaults", "transfer", signer?.accountAddress],
    mutationFn: async (intent) => {
      if (!signer) throw new Error("Trading signer not ready");
      if (!signer.isCurrent()) throw new Error("Trading signer identity changed");
      await executeVaultTransfer(signer.exchange, intent);
    },
  });
}
