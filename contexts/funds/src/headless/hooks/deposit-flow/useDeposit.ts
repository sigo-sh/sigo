/**
 * useDeposit — 充值 mutation hook（薄封装 executeDeposit）。
 *
 * wallet 由调用方传入（app 传 `useHyperliquidAuth().masterWallet`），network 取平台 runtime 的
 * NetworkConfig，随当前 testnet/mainnet 走。
 *
 * mutation 生命周期同步写 Deposit Flow（ADR-0155）：发起即 `signing`，tx 上链即 `crediting`，
 * 上链前失败（含钱包拒签）即结束 Flow。HyperEVM route 由 `useHyperEvmDeposit` 承担（ADR-0158），本 hook
 * 不为它建 Flow。自动桥（`flowOrigin: "receive-address"`）没有签名阶段，
 * 只在 tx 上链时建一条 `crediting` Flow，失败不留 Flow。到账检测与阶段展示归 `useDepositFlow`。
 *
 * mutation key 带上 master 地址：登出 / 切账户时 React Query 会重置 mutation，上一个账户的
 * 进行态、错误与「自动桥已发出」不会串到下一个账户。
 */
import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";

import type { DepositFlowOrigin } from "../../../domain/deposit-flow/DepositFlow";
import { depositFlowIntentFor } from "../../../domain/deposit-flow/depositFlowIntent";
import {
  getDefaultFundingRoute,
  getFundingRoutes,
  type FundingRoute,
} from "../../../domain/FundingRoute";
import { defaultUsdcRouting, type UsdcRouting } from "../../../domain/usdcRouting";
import {
  executeDeposit,
  type DepositResult,
  type DepositWallet,
} from "../../../infrastructure/deposit/DepositExecutor";
import { depositFlowKey, depositFlowStore } from "../../stores/depositFlowStore";

export interface UseDepositOptions {
  /** 发起充值的 master 钱包；未就绪传 null（mutate 时会抛错）。 */
  readonly wallet: DepositWallet | null;
  /** HL `usdcRouting` 按方向的默认 route（`useUsdcRouting().data`）；缺省按 Legacy 兜底。 */
  readonly usdcRouting?: UsdcRouting;
  readonly route?: FundingRoute;
  readonly cctpFeeUsdc?: string | null;
  /** 资金来源；缺省 `wallet`（用户在钱包里签名）。自动桥传 `receive-address`。 */
  readonly flowOrigin?: DepositFlowOrigin;
}

export function useDeposit({
  wallet,
  usdcRouting: usdcRoutingOverride,
  route: routeOverride,
  cctpFeeUsdc = null,
  flowOrigin = "wallet",
}: UseDepositOptions): UseMutationResult<DepositResult, Error, string> {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const usdcRouting = usdcRoutingOverride ?? defaultUsdcRouting(network);
  const route =
    routeOverride ?? getDefaultFundingRoute(getFundingRoutes(network, "deposit", usdcRouting));
  const flowKey =
    wallet && route.id !== "hyperevm" ? depositFlowKey(currentNetwork, wallet.address) : null;
  const flowIntent = (amountUsdc: string) =>
    depositFlowIntentFor(route, amountUsdc, cctpFeeUsdc, flowOrigin);
  return useMutation<DepositResult, Error, string>({
    mutationKey: ["hyperliquid-deposit", route.id, wallet?.address.toLowerCase() ?? null],
    onMutate: (amountUsdc) => {
      if (flowKey === null || flowOrigin === "receive-address") return;
      depositFlowStore.getState().begin(flowKey, flowIntent(amountUsdc));
    },
    mutationFn: (amountUsdc) => {
      if (!wallet) {
        throw new Error("useDeposit: master wallet not ready");
      }
      return executeDeposit({ wallet, route, amountUsdc, cctpFeeUsdc });
    },
    onSuccess: (result, amountUsdc) => {
      if (flowKey === null) return;
      const submission = { txHash: result.txHash, submittedAt: Date.now() };
      if (flowOrigin === "wallet") {
        depositFlowStore.getState().dispatch(flowKey, { type: "submitted", ...submission });
        return;
      }
      depositFlowStore.getState().recordSubmitted(flowKey, flowIntent(amountUsdc), submission);
    },
    onError: () => {
      if (flowKey === null || flowOrigin === "receive-address") return;
      depositFlowStore.getState().dispatch(flowKey, { type: "rejected" });
    },
  });
}
