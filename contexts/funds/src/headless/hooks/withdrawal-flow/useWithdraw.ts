/**
 * useWithdraw — 提现 mutation hook（薄封装 executeWithdraw）。
 *
 * master 钱包自取 Account Supplier（ADR-0108 A5：写 hook 自取签名能力，壳不转手），network 取平台
 * runtime 的 NetworkConfig。资金口径（perp withdrawable / mode-aware maximum）
 * 由调用方在 mutate 时注入当前值（app 从 AccountSummary 读模型取），hook 不自己拉数。
 *
 * mutation 生命周期同步写 Withdrawal Flow（ADR-0156）：发起即 `signing`（签名进度随执行计划更新），
 * HyperCore 接受（HL 回 `ok`）即 `processing`，并记住本账户这次用户自填的目的地址供下次预填（ADR-0160）；提现 action 发出后结果未知（落地口径 `unknown`）即
 * `confirming`，交给 `useWithdrawalFlow` 用 HL 账本核实；确定没提交即结束 Flow。
 * 核实、到账检测与阶段展示归 `useWithdrawalFlow`。
 *
 * mutation key 带上 master 地址：登出 / 切账户时 React Query 会重置 mutation，上一个账户的
 * 进行态与错误不会串到下一个账户。
 */
import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import { useAccountContext } from "@sigla/account";
import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import { asAddress, createExchangeClient, type Address } from "@sigla/shared-kernel";

import {
  getDefaultFundingRoute,
  getFundingRoutes,
  type FundingRoute,
} from "../../../domain/FundingRoute";
import { defaultUsdcRouting, type UsdcRouting } from "../../../domain/usdcRouting";
import { validateWithdrawDestination } from "../../../domain/withdraw/withdrawDestination";
import {
  withdrawSubmissionDisposition,
  WithdrawWriteError,
} from "../../../domain/withdraw/WithdrawError";
import { withdrawalFlowIntentFor } from "../../../domain/withdrawal-flow/withdrawalFlowIntent";
import {
  executeWithdraw,
  type WithdrawBalances,
  type WithdrawProgress,
  type WithdrawResult,
} from "../../../infrastructure/withdraw/WithdrawExecutor";
import { createWithdrawNonceTracker } from "../../../infrastructure/withdraw/withdrawNonceTracker";
import { useFundsIo } from "../../providers/fundsIo";
import { withdrawalFlowKey, withdrawalFlowStore } from "../../stores/withdrawalFlowStore";
import { rememberWithdrawDestination } from "../../stores/withdrawDestinationMemoryStore";

export interface UseWithdrawOptions {
  /** HL `usdcRouting` 按方向的默认 route（`useUsdcRouting().data`）；缺省按 Legacy 兜底。 */
  readonly usdcRouting?: UsdcRouting;
  readonly route?: FundingRoute;
  readonly cctpFeeUsdc?: string | null;
  /** 实际 user-signed action 执行计划的进度回调（web 改读 Withdrawal Flow 的签名步骤）。 */
  readonly onProgress?: (progress: WithdrawProgress) => void;
  /**
   * 写后回读（必填）：成功与失败**都**调——失败路径同样可能已改动账户（分离账户 spot→perp 第一腿
   * 落地后第二腿才失败）。不回读就重试，会拿旧的 withdrawable 再算一次缺口、重复划转。挂在 hook 级
   * 而不是 `mutate` 级：后者在观察者被 reset / 卸载摘掉后就不再触发。
   */
  readonly afterWrite: () => void;
}

export interface WithdrawVars {
  /** 用户输入的 human USDC 金额。 */
  readonly amountUsdc: string;
  /**
   * 目标链收款地址（ADR-0160「提现目的地址」）：外部钱包传已连钱包自身；内嵌钱包传用户填写、
   * 已过 `validateWithdrawDestination` 与制裁闸的地址。
   */
  readonly destination: Address;
  /** mutate 时刻的资金口径快照。 */
  readonly balances: WithdrawBalances;
  /** 统一余额账户（unified/portfolioMargin）→ 跳 spot→perp 划转直接 withdraw3（见 WithdrawExecutor）。 */
  readonly isUnified: boolean;
}

export interface WithdrawSubmission extends WithdrawResult {
  /** 提现 action 的签名 nonce（Withdrawal Flow 的关联键）。 */
  readonly signedNonce: number;
}

export function useWithdraw({
  usdcRouting: usdcRoutingOverride,
  route: routeOverride,
  cctpFeeUsdc = null,
  onProgress,
  afterWrite,
}: UseWithdrawOptions): UseMutationResult<WithdrawSubmission, Error, WithdrawVars> {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const io = useFundsIo();
  const usdcRouting = usdcRoutingOverride ?? defaultUsdcRouting(network);
  const route =
    routeOverride ?? getDefaultFundingRoute(getFundingRoutes(network, "withdraw", usdcRouting));
  const { masterWallet: wallet } = useAccountContext();
  const flowKey =
    wallet && route.id !== "hyperevm" ? withdrawalFlowKey(currentNetwork, wallet.address) : null;
  return useMutation<WithdrawSubmission, Error, WithdrawVars>({
    mutationKey: ["funds", "withdraw", route.id, wallet?.address.toLowerCase() ?? null],
    onMutate: ({ amountUsdc, destination }) => {
      if (flowKey === null || !wallet) return;
      const intent = withdrawalFlowIntentFor(route, amountUsdc, cctpFeeUsdc, {
        master: wallet.address,
        destination,
      });
      if (intent !== null) withdrawalFlowStore.getState().begin(flowKey, intent);
    },
    mutationFn: async ({ amountUsdc, destination, balances, isUnified }) => {
      if (!wallet) {
        throw new Error("useWithdraw: master wallet not ready");
      }
      // 目的地执行层复查：自定义目的地已上线，格式 / 零地址 / 系统地址 / 协议合约不能只靠表单把关
      // （SIGLA-1398 包 B）。制裁筛查是异步的另一道，仍由调用方的 screening 闸负责。
      const destinationIssue = validateWithdrawDestination({ destination, network });
      if (destinationIssue !== null) {
        throw new WithdrawWriteError(
          "preDispatch",
          `useWithdraw: withdraw destination rejected (${destinationIssue})`,
        );
      }
      const nonces = createWithdrawNonceTracker();
      const native = wallet.nativeConfirmation;
      const result = await executeWithdraw({
        exchange: io.createExchange(network, wallet, nonces.nonceManager),
        // 本地钱包（金库 / 配对手机）带原子批签面：分离账户 spot→perp 补足与提现合成一批（SIGLA-1508）。
        nativeBatch:
          native === undefined
            ? undefined
            : {
                address: wallet.address,
                network,
                signTypedDataBatch: (batch) => native.signTypedDataBatch(batch),
                nextNonce: nonces.nonceManager,
                exchangeFactory: (deps) => createExchangeClient(network, deps),
              },
        route,
        cctpFeeUsdc,
        destination: asAddress(destination.toLowerCase()),
        amountUsdc,
        balances,
        isUnified,
        onProgress: (progress) => {
          nonces.onProgress(progress);
          if (flowKey !== null) {
            withdrawalFlowStore
              .getState()
              .dispatch(flowKey, { type: "signingProgress", step: progress });
          }
          onProgress?.(progress);
        },
      }).catch((error: unknown) => {
        // 提现 action 已取过 nonce（签名之后）且结果未知：钱可能已出账，进 `confirming` 由账本核实，
        // 不结束 Flow（随后 onError 的 `abandoned` 对 `confirming` 不生效）。nonce 在签名前按时钟生成，
        // 取作提交时刻的下界。分离账户第一腿结果未知时提现 action 还没发，照常结束。
        const withdrawNonce = nonces.withdrawNonce();
        if (
          flowKey !== null &&
          withdrawNonce !== null &&
          withdrawSubmissionDisposition(error) === "unknown"
        ) {
          withdrawalFlowStore.getState().dispatch(flowKey, {
            type: "unconfirmed",
            signedNonce: withdrawNonce.toString(),
            submittedAt: withdrawNonce,
            confirmingSince: Date.now(),
          });
        }
        throw error;
      });
      const signedNonce = nonces.withdrawNonce();
      if (signedNonce === null) {
        // HL 已接受却拿不到关联键：SDK 每个 action 必经 nonceManager，走到这里是接线错误。按「结果未知」
        // 落地（不诱导重试），而不是谎报成功或没提交。
        throw new WithdrawWriteError("ambiguous", "useWithdraw: withdraw nonce was not recorded");
      }
      return { ...result, signedNonce };
    },
    onSuccess: (submission, { destination }) => {
      if (flowKey === null || !wallet) return;
      // 只记用户自填的地址：目的地 = master（外部钱包固定 / 壳尚未接入填写）不记，
      // 否则日后会给内嵌钱包用户预填内嵌 master——ADR-0160 明令避免。
      if (destination.toLowerCase() !== wallet.address.toLowerCase()) {
        rememberWithdrawDestination(currentNetwork, wallet.address, destination);
      }
      withdrawalFlowStore.getState().dispatch(flowKey, {
        type: "accepted",
        amount: submission.amountUsdc,
        signedNonce: submission.signedNonce.toString(),
        submittedAt: Date.now(),
      });
    },
    onError: () => {
      if (flowKey === null) return;
      withdrawalFlowStore.getState().dispatch(flowKey, { type: "abandoned" });
    },
    onSettled: () => {
      afterWrite();
    },
  });
}
