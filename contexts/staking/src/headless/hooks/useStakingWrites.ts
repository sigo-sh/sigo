/**
 * 质押写路径 mutation hook —— master 钱包直签(ADR-0107 D2)。
 *
 * master 钱包与 nonce 单调源自取 Account Supplier(ADR-0108 A5:写 hook 自取签名能力,壳不转手),
 * network 取平台 runtime(ADR-0323 §3),写口工厂取 staking runtime。写后回读由壳经 `useRefreshStakingOverview` 组合。
 */
import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import { useAccountContext } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";

import type { StakingTransferIntent, TokenDelegateIntent } from "../../domain/Staking";
import {
  executeStakingTransfer,
  executeTokenDelegate,
  type StakingExchange,
} from "../../infrastructure/StakingExchangeClient";
import { useStakingRuntime } from "../providers/stakingRuntimeSlot";

function useStakingWrite<TIntent>(
  operation: "transfer" | "tokenDelegate",
  execute: (exchange: StakingExchange, intent: TIntent) => Promise<unknown>,
): UseMutationResult<unknown, Error, TIntent> {
  const { masterWallet, nextMasterNonce } = useAccountContext();
  const { network } = usePlatformRuntime();
  const { createExchange } = useStakingRuntime();
  return useMutation<unknown, Error, TIntent>({
    mutationKey: ["staking", operation],
    mutationFn: (intent) => {
      if (!masterWallet) throw new Error(`staking ${operation}: master wallet not ready`);
      return execute(createExchange(network, masterWallet, nextMasterNonce), intent);
    },
  });
}

/** spot ↔ staking 余额互转(cDeposit / cWithdraw)。 */
export function useStakingTransfer(): UseMutationResult<unknown, Error, StakingTransferIntent> {
  return useStakingWrite("transfer", executeStakingTransfer);
}

/** 委托 / 解委托(tokenDelegate)。 */
export function useTokenDelegate(): UseMutationResult<unknown, Error, TokenDelegateIntent> {
  return useStakingWrite("tokenDelegate", executeTokenDelegate);
}
