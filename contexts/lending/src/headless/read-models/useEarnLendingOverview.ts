import type BigNumber from "bignumber.js";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { calculateLendingEarnedUsd } from "../../domain/calculators/earnInterest";
import { calculateLendingSummary } from "../../domain/calculators/lendingSummary";
import { useEarnInterest, useLendingAccountState, useLendingReserves } from "../useLendingState";

export interface EarnLendingOverview {
  /** Lend 已供给总额（USD）；账户或 reserves 未就绪 ⇒ undefined。 */
  readonly suppliedUsd: BigNumber | undefined;
  /** 累计供给利息折 USD（现价）；数据未就绪或不完整 ⇒ undefined。 */
  readonly earnedUsd: BigNumber | undefined;
}

/**
 * Earn 页总览条的 Lend 两项（读模型）：reserves / 账户状态走 `cached` 读（与 Lend tab 同 queryKey 共享缓存），
 * Interest 与 Portfolio Interest 视图同一缓存。`accountAddress` / `interestAddress` 分开传以保持各自既有 queryKey。
 */
export function useEarnLendingOverview(input: {
  readonly accountAddress: Address | undefined;
  readonly interestAddress: Address | undefined;
  readonly demand: MarketDataDemand;
  readonly tokens: ReadonlyArray<{ readonly index: number; readonly name: string }>;
}): EarnLendingOverview {
  const reserves = useLendingReserves();
  const account = useLendingAccountState(input.accountAddress);
  const interest = useEarnInterest(input.interestAddress, input.demand);
  return {
    suppliedUsd: calculateLendingSummary(account.data, reserves.data).totalSuppliedUsdc,
    earnedUsd:
      interest.data === undefined || reserves.data === undefined
        ? undefined
        : calculateLendingEarnedUsd(interest.data, input.tokens, reserves.data),
  };
}
