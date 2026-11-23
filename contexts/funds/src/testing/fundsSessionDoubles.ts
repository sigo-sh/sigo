/**
 * 提现会话的测试替身：**真**会话编排（渲染分支 / 重置规则 / 自动桥阻断门）+ 调用方注入的读源与
 * mutation hook。壳测试先替好各个底层 hook（选择态替身 / USDC 会话替身 /
 * 假 Flow / 假 mutation），再把**同一个替身对象**交给这里——壳测试不复刻编排逻辑，只控制读源。
 *
 * 接线与 `useWithdrawSession` 逐行同构（生产 hook 不能收注入 hook：React Compiler
 * 会判「动态 hook」整函数 bail）。
 */
import { useAccountMode } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import type { FundingDirection } from "../domain/funding-capability/FundingCapability";
import type { FundingRoute } from "../domain/FundingRoute";
import { hyperEvmSessionSources } from "../headless/hooks/funds-session/fundsAccountSources";
import type {
  FundingCapabilitySelection,
  UseFundingCapabilitySelectionOptions,
} from "../headless/hooks/useFundingCapabilitySelection";
import type { UseHyperEvmWithdrawOptions } from "../headless/hooks/withdrawal-flow/useHyperEvmWithdraw";
import type {
  UsdcWithdraw,
  UseUsdcWithdrawOptions,
} from "../headless/hooks/withdrawal-flow/useUsdcWithdraw";
import type {
  WithdrawalFlowControl,
  WithdrawalFlowView,
} from "../headless/hooks/withdrawal-flow/useWithdrawalFlow";
import {
  composeWithdrawSession,
  selectedHyperEvmRoute,
  withdrawIsUnified,
  type HyperEvmWithdrawMutation,
  type UseWithdrawSessionOptions,
  type WithdrawSession,
} from "../headless/hooks/withdrawal-flow/useWithdrawSession";

type SelectionHook = (
  direction: FundingDirection,
  options: UseFundingCapabilitySelectionOptions,
) => FundingCapabilitySelection;

/** 提现会话的底层 hook（名字与 `@sigla/funds` 包根导出同名，壳测试直接传 mock 对象）。 */
export interface WithdrawSessionHooksDouble {
  readonly useFundingCapabilitySelection: SelectionHook;
  readonly useUsdcWithdraw: (options: UseUsdcWithdrawOptions) => UsdcWithdraw;
  readonly useHyperEvmWithdraw: (options: UseHyperEvmWithdrawOptions) => HyperEvmWithdrawMutation;
  readonly useWithdrawalFlow: (
    address: UseWithdrawSessionOptions["address"],
  ) => WithdrawalFlowControl;
}

export function useWithdrawSessionDouble(
  { address, wallet, demand, sources, requestedCoin = null }: UseWithdrawSessionOptions,
  hooks: WithdrawSessionHooksDouble,
): WithdrawSession {
  const { network } = usePlatformRuntime();
  const hyperEvm = hyperEvmSessionSources("withdraw", wallet, demand, sources.hyperEvm, network);
  const selection = hooks.useFundingCapabilitySelection("withdraw", {
    enabled: demand.data,
    hyperEvmUsdcAsset: hyperEvm.usdcAsset,
    requestedCoin,
  });
  const accountMode = useAccountMode(address, demand);
  const withdraw = hooks.useUsdcWithdraw({
    route: selection.route,
    enabled: demand.data,
    account: sources.accountSummary.data,
    isUnified: withdrawIsUnified(accountMode.data),
    afterWrite: () => void sources.refreshAccountBalances(),
  });
  const hyperEvmWithdraw = hooks.useHyperEvmWithdraw({
    wallet,
    route: selectedHyperEvmRoute(selection.route),
  });
  const withdrawalFlow = hooks.useWithdrawalFlow(address);
  return composeWithdrawSession({
    selection,
    accountMode,
    sources,
    withdraw,
    hyperEvmWithdraw,
    hyperEvmBalances: hyperEvm.balances,
    withdrawalFlow,
  });
}
