import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";

import type { VaultCreationIntent } from "../../domain/vaultCreation";
import { executeVaultCreation } from "../../infrastructure/VaultCreationExecutor";

/** 官方创建路径走 agent 签名：用 TradingSigner 已装 nonce / 过期 / 重试的 `exchange`（ADR-0323 §4）。 */
export function useCreateVault(): UseMutationResult<Address, Error, VaultCreationIntent> {
  const signer = useTradingSigner();
  return useMutation<Address, Error, VaultCreationIntent>({
    mutationKey: ["vaults", "create", signer?.accountAddress],
    mutationFn: async (intent) => {
      if (!signer) throw new Error("Trading signer not ready");
      if (!signer.isCurrent()) throw new Error("Trading signer identity changed");
      return executeVaultCreation(signer.exchange, intent);
    },
  });
}
