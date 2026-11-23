/**
 * useHyperEvmWithdraw — HyperEVM route 的提现 mutation（ADR-0159）。
 *
 * 执行复用 Core→EVM transfer 的 `executeCoreToEvm`（master 签 `sendAsset` 发到 USDC system address），
 * 生命周期与 `useWithdraw` 同口径写 Withdrawal Flow：签名前先读提交前闸
 * （`CoreDepositWallet.paused()` / `USDC.paused()` / `USDC.isBlacklisted(master)`，任何一个为 true 或读不到
 * 就以 `preDispatch` 失败、不弹签名、不建 Flow，ADR-0159 决策 9），闸开着即 `signing`；HyperCore 接受（HL 回 `ok`）即 `processing`；
 * action 发出后结果未知（执行器标 `ambiguous`）即 `confirming`，交给 `useWithdrawalFlow` 用 HL 账本按签名 nonce 核实；
 * 确定没提交即结束 Flow。到账判据（system tx）与阶段展示归 `useWithdrawalFlow`——本 hook 不轮询余额。
 *
 * 挂在常驻宿主（弹窗宿主）而非表单里：签名开始后宿主即切到 Flow 阶段页、表单卸载，拒签 / 闸关着结束 Flow 后
 * 表单重挂，仍要从本 mutation 读到错误。宿主同时服务所有 route，故 `route` 可为 `null`（当前不是 HyperEVM route），
 * 此时 mutate 直接报错、不建 Flow。
 *
 * mutation key 带上 master 地址：登出 / 切账户时 React Query 重置 mutation，进行态不串账户。
 */
import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";

import { offersHyperEvmRoute, type HyperEvmFundingRoute } from "../../../domain/FundingRoute";
import {
  HyperEvmWithdrawalBlockedError,
  hyperEvmWithdrawalGateBlock,
} from "../../../domain/withdraw/hyperEvmWithdrawalGate";
import {
  withdrawSubmissionDisposition,
  WithdrawWriteError,
} from "../../../domain/withdraw/WithdrawError";
import type { WithdrawalSigningStep } from "../../../domain/withdrawal-flow/WithdrawalFlow";
import { withdrawalFlowIntentFor } from "../../../domain/withdrawal-flow/withdrawalFlowIntent";
import { executeCoreToEvm } from "../../../infrastructure/CoreEvmTransferExecutor";
import type { FundsActionWallet } from "../../../infrastructure/FundsExchangeClient";
import { createWithdrawNonceTracker } from "../../../infrastructure/withdraw/withdrawNonceTracker";
import { useFundsIo } from "../../providers/fundsIo";
import { withdrawalFlowKey, withdrawalFlowStore } from "../../stores/withdrawalFlowStore";

/** 单签：只有 `sendAsset` 一个 user-signed action。 */
const SINGLE_SIGNATURE: WithdrawalSigningStep = { phase: "withdraw", step: 1, total: 1 };

export interface UseHyperEvmWithdrawOptions {
  /** 发起提现的 master 钱包；未就绪传 null（mutate 时会抛错）。 */
  readonly wallet: FundsActionWallet | null;
  /** 当前选中的 HyperEVM route；当前 route 不是 HyperEVM 时传 `null`。 */
  readonly route: HyperEvmFundingRoute | null;
}

export interface HyperEvmWithdrawSubmission {
  /** 实际提交的金额（已按 Core↔EVM 两侧精度规范化）。 */
  readonly amount: string;
  /** `sendAsset` 的签名 nonce（Withdrawal Flow 账本核实的关联键）。 */
  readonly signedNonce: number;
}

export function useHyperEvmWithdraw({
  wallet,
  route,
}: UseHyperEvmWithdrawOptions): UseMutationResult<HyperEvmWithdrawSubmission, Error, string> {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const io = useFundsIo();
  const flowKey = wallet && route ? withdrawalFlowKey(currentNetwork, wallet.address) : null;
  return useMutation<HyperEvmWithdrawSubmission, Error, string>({
    mutationKey: ["hyperevm-withdraw", wallet?.address.toLowerCase() ?? null],
    mutationFn: async (amount) => {
      // kill switch 执行层复查（与 UI 投影同一谓词）：关闸时不弹签名、不建 Flow（SIGLA-1398 包 B）。
      if (!network.isCoreEvmTransferEnabled()) {
        throw new WithdrawWriteError(
          "preDispatch",
          "useHyperEvmWithdraw: Core ↔ HyperEVM transfer is disabled",
        );
      }
      if (!wallet) {
        throw new WithdrawWriteError("preDispatch", "useHyperEvmWithdraw: master wallet not ready");
      }
      if (!route) {
        throw new WithdrawWriteError(
          "preDispatch",
          "useHyperEvmWithdraw: HyperEVM route not selected",
        );
      }
      // 壳按同一谓词不发布该 route；执行层再兜一道，任何新入口都签不出一笔会搁浅的提现。
      if (!offersHyperEvmRoute("withdraw", wallet)) {
        throw new WithdrawWriteError(
          "preDispatch",
          "useHyperEvmWithdraw: HyperEVM route is not offered to app-custodied wallets",
        );
      }
      // 提交前闸 fail closed：读不到按关着处理，不弹签名。
      const reading = await io
        .readHyperEvmWithdrawalGate(network, wallet.address)
        .catch((error: unknown) => {
          console.warn("[funds] HyperEVM withdrawal gate read failed:", error);
          return null;
        });
      const blocked = hyperEvmWithdrawalGateBlock(reading);
      if (blocked !== null) throw new HyperEvmWithdrawalBlockedError(blocked);
      // 闸开着才建 Flow：读闸期间宿主停在表单（CTA loading），闸关着时不闪一下签名页再退回。
      const intent =
        flowKey === null
          ? null
          : withdrawalFlowIntentFor(route, amount, null, {
              master: wallet.address,
              destination: wallet.address,
            });
      if (flowKey !== null && intent !== null)
        withdrawalFlowStore.getState().begin(flowKey, intent);

      const nonces = createWithdrawNonceTracker();
      nonces.onProgress(SINGLE_SIGNATURE);
      if (flowKey !== null) {
        withdrawalFlowStore
          .getState()
          .dispatch(flowKey, { type: "signingProgress", step: SINGLE_SIGNATURE });
      }
      const submitted = await executeCoreToEvm(
        io.createExchange(network, wallet, nonces.nonceManager),
        route.coreEvmAsset,
        amount,
      ).catch((error: unknown) => {
        // action 已取过 nonce（签名之后）且结果未知：钱可能已出账，进 `confirming` 由账本按签名 nonce 核实，
        // 不结束 Flow（随后 onError 的 `abandoned` 对 `confirming` 不生效）。nonce 在签名前按时钟生成，取作提交时刻的下界。
        const signedNonce = nonces.withdrawNonce();
        if (
          flowKey !== null &&
          signedNonce !== null &&
          withdrawSubmissionDisposition(error) === "unknown"
        ) {
          withdrawalFlowStore.getState().dispatch(flowKey, {
            type: "unconfirmed",
            signedNonce: signedNonce.toString(),
            submittedAt: signedNonce,
            confirmingSince: Date.now(),
          });
        }
        throw error;
      });
      const signedNonce = nonces.withdrawNonce();
      if (signedNonce === null) {
        // HL 已接受却拿不到关联键：SDK 每个 action 必经 nonceManager，走到这里是接线错误。按「结果未知」
        // 落地（不诱导重试），而不是谎报成功或没提交。
        throw new WithdrawWriteError(
          "ambiguous",
          "useHyperEvmWithdraw: sendAsset nonce was not recorded",
        );
      }
      return { amount: submitted, signedNonce };
    },
    onSuccess: (submission) => {
      if (flowKey === null) return;
      withdrawalFlowStore.getState().dispatch(flowKey, {
        type: "accepted",
        amount: submission.amount,
        signedNonce: submission.signedNonce.toString(),
        submittedAt: Date.now(),
      });
    },
    onError: () => {
      if (flowKey === null) return;
      withdrawalFlowStore.getState().dispatch(flowKey, { type: "abandoned" });
    },
  });
}
