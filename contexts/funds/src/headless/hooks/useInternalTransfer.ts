import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import { useAccountContext } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";

import {
  executeInternalTransfer,
  type InternalTransferBalances,
  type InternalTransferDirection,
  type InternalTransferResult,
} from "../../infrastructure/InternalTransferExecutor";
import { useFundsIo } from "../providers/fundsIo";

export interface InternalTransferVars {
  readonly direction: InternalTransferDirection;
  readonly amountUsdc: string;
  readonly balances: InternalTransferBalances;
}

/** perps ⇄ spot USDC 划转；master 钱包自取 Account Supplier（ADR-0108 A5）。 */
export function useInternalTransfer(): UseMutationResult<
  InternalTransferResult,
  Error,
  InternalTransferVars
> {
  const { network } = usePlatformRuntime();
  const io = useFundsIo();
  const { masterWallet } = useAccountContext();
  return useMutation<InternalTransferResult, Error, InternalTransferVars>({
    mutationKey: ["funds", "internal-transfer"],
    mutationFn: (vars) => {
      if (!masterWallet) throw new Error("useInternalTransfer: master wallet not ready");
      return executeInternalTransfer({
        // 不传 nonceManager：沿用 funds 私有 nonce 源（见 FundsExchangeClient 的 ⚠️ 说明）。
        exchange: io.createExchange(network, masterWallet),
        ...vars,
      });
    },
  });
}
