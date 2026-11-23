/**
 * useHyperEvmDeposit — HyperEVM route 的充值 mutation（ADR-0158）。
 *
 * 执行复用 Core↔EVM transfer 的 `executeEvmToCore`（USDC = approve + `CoreDepositWallet.deposit`），
 * 生命周期与 `useDeposit` 同口径写 Deposit Flow：发起即 `signing`，两签路径逐步写子步骤
 * （approve → deposit），deposit tx 发出即 `crediting`，上链前失败（含任一步拒签、approve 回滚）即结束 Flow。
 * 到账判据（账本 `spotTransfer`）、来源 tx 回滚检测与阶段展示归 `useDepositFlow`——本 hook 不等 receipt、
 * 不轮询余额，关弹窗 / 刷新后 Flow 照常推进。
 *
 * 挂在常驻宿主（弹窗宿主 / 充值屏容器）而非表单里：签名开始后宿主即切到 Flow 阶段页、表单卸载，
 * 拒签结束 Flow 后表单重挂，仍要从本 mutation 读到错误（「Nothing was sent」）。宿主同时服务所有 route，
 * 故 `route` 可为 `null`（当前不是 HyperEVM route），此时 mutate 直接报错、不建 Flow。
 *
 * mutation key 带上 master 地址：登出 / 切账户时 React Query 重置 mutation，进行态不串账户。
 */
import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import type { SessionWallet } from "@sigla/account";
import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";

import { depositFlowIntentFor } from "../../../domain/deposit-flow/depositFlowIntent";
import type { HyperEvmFundingRoute } from "../../../domain/FundingRoute";
import { executeEvmToCore } from "../../../infrastructure/CoreEvmTransferExecutor";
import { useFundsIo } from "../../providers/fundsIo";
import { depositFlowKey, depositFlowStore } from "../../stores/depositFlowStore";

export interface UseHyperEvmDepositOptions {
  /** 发起充值的 master 钱包；未就绪传 null（mutate 时会抛错）。 */
  readonly wallet: SessionWallet | null;
  /** 当前选中的 HyperEVM route；当前 route 不是 HyperEVM 时传 `null`。 */
  readonly route: HyperEvmFundingRoute | null;
}

export function useHyperEvmDeposit({
  wallet,
  route,
}: UseHyperEvmDepositOptions): UseMutationResult<`0x${string}`, Error, string> {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const io = useFundsIo();
  const flowKey = wallet && route ? depositFlowKey(currentNetwork, wallet.address) : null;
  return useMutation<`0x${string}`, Error, string>({
    mutationKey: ["hyperevm-deposit", wallet?.address.toLowerCase() ?? null],
    onMutate: (amount) => {
      if (flowKey === null || route === null) return;
      depositFlowStore
        .getState()
        .begin(flowKey, depositFlowIntentFor(route, amount, null, "wallet"));
    },
    mutationFn: (amount) => {
      if (!wallet) {
        throw new Error("useHyperEvmDeposit: master wallet not ready");
      }
      if (!route) {
        throw new Error("useHyperEvmDeposit: HyperEVM route not selected");
      }
      return executeEvmToCore(
        wallet,
        network.getHyperEvmChainId(),
        route.coreEvmAsset,
        amount,
        io.createHyperEvmReader(network),
        {
          onSigningStep: (step) => {
            if (flowKey !== null) {
              depositFlowStore.getState().dispatch(flowKey, { type: "signingStep", step });
            }
          },
        },
      );
    },
    onSuccess: (txHash) => {
      if (flowKey === null) return;
      depositFlowStore
        .getState()
        .dispatch(flowKey, { type: "submitted", txHash, submittedAt: Date.now() });
    },
    onError: () => {
      if (flowKey === null) return;
      depositFlowStore.getState().dispatch(flowKey, { type: "rejected" });
    },
  });
}
