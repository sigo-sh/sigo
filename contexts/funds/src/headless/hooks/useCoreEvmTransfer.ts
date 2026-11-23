import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import BigNumber from "bignumber.js";

import { useAccountContext } from "@sigla/account";
import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import {
  createCoreEvmTransferPreflight,
  type CoreEvmTransferPreflight,
} from "../../application/CoreEvmTransferPreflight";
import {
  createCoreEvmTransferRunner,
  type CoreEvmTransferGateBlock,
  type CoreEvmTransferSubmission,
} from "../../application/CoreEvmTransferRunner";
import {
  coreEvmTransferFlowAsset,
  type CoreEvmTransferDirection,
} from "../../domain/core-evm-transfer-flow/CoreEvmTransferFlow";
import {
  normalizeCoreEvmTransferAmount,
  toEvmTransferUnits,
  type CoreEvmGasValidation,
  type CoreEvmTransferAmountValidation,
  type CoreEvmTransferAsset,
} from "../../domain/CoreEvmTransferAsset";
import { hyperEvmWithdrawalGateBlock } from "../../domain/withdraw/hyperEvmWithdrawalGate";
import { executeCoreToEvm, executeEvmToCore } from "../../infrastructure/CoreEvmTransferExecutor";
import {
  quoteCoreToEvmGas,
  quoteEvmToCoreGas,
  readHyperEvmBalances,
  type HyperEvmBalances,
  type HyperEvmGasQuote,
} from "../../infrastructure/HyperEvmReader";
import { useFundsIo, type FundsIo } from "../providers/fundsIo";
import {
  coreEvmTransferFlowKey,
  coreEvmTransferFlowStore,
  waitForCoreEvmTransferConclusion,
} from "../stores/coreEvmTransferFlowStore";
import {
  useCoreEvmTransferFlow,
  type CoreEvmTransferFlowView,
} from "./core-evm-transfer-flow/useCoreEvmTransferFlow";

export interface UseCoreEvmTransferOptions {
  readonly asset: CoreEvmTransferAsset;
  readonly coreBalance: BigNumber;
  readonly coreHypeBalance: BigNumber;
  readonly refreshCoreBalances: () => Promise<void>;
  /** 首帧 gas 报价的方向；壳换币种时重挂本 hook，需沿用用户已选方向（缺省 Spot → EVM，同官方）。 */
  readonly initialDirection?: CoreEvmTransferDirection;
}

/** 确定什么都没发出的提交失败（提交前闸 / 拒签 / HL 明确拒绝 / 重复提交）。 */
export type CoreEvmTransferSubmitFailure = Extract<CoreEvmTransferSubmission, { status: "failed" }>;

/**
 * 一次 `submit` 的最终结果（ADR-0238）：没发出（`CoreEvmTransferSubmitFailure`），或发出后 Flow 给出的结论——
 * `arrived` / EVM→Spot 用户 tx revert（`evmReverted`）/ Spot→EVM 匹配到但复查会 revert（`unverified`）/
 * Flow 没给结论就结束（`ended`：用户结束跟踪等）。
 */
export type CoreEvmTransferResult =
  | CoreEvmTransferSubmitFailure
  | { readonly status: "arrived" }
  | { readonly status: "failed"; readonly reason: "evmReverted" }
  | { readonly status: "unverified" }
  | { readonly status: "ended" };

export interface CoreEvmTransferControl {
  /** 当前账户的账户内划转 Flow（签名中起即有；关弹窗 / 刷新后仍在）。可能是另一种资产的那一笔。 */
  readonly flow: CoreEvmTransferFlowView | null;
  /** 最近一次提交确定没发出的原因；`reset` / 下一次提交清除。 */
  readonly submitFailure: CoreEvmTransferSubmitFailure | null;
  readonly evmBalances: HyperEvmBalances | undefined;
  readonly isBalancesLoading: boolean;
  readonly gasQuote: HyperEvmGasQuote | undefined;
  readonly isGasLoading: boolean;
  /** 闸检查 + 签名进行中。 */
  readonly isPending: boolean;
  readonly isEnabled: boolean;
  sourceBalance(direction: CoreEvmTransferDirection): BigNumber | null;
  maximum(direction: CoreEvmTransferDirection): BigNumber | null;
  validate(
    direction: CoreEvmTransferDirection,
    amount: string,
  ): {
    readonly amount: CoreEvmTransferAmountValidation;
    readonly gas: CoreEvmGasValidation | null;
  };
  quoteGas(direction: CoreEvmTransferDirection, amount: string): void;
  /** 提交并等到结论（不必等：Flow 已接手，壳读 `flow` 即可；promise 供关掉后的 toast 用）。 */
  submit(direction: CoreEvmTransferDirection, amount: string): Promise<CoreEvmTransferResult>;
  /** 看完结论后确认：结束 Flow、清掉提交失败。 */
  finish(): void;
  /** 过了结束阈值仍没到账时放弃跟踪。 */
  endTracking(): void;
  /** 清掉提交失败（换方向 / 改金额）。 */
  reset(): void;
}

interface TransferVariables {
  readonly direction: CoreEvmTransferDirection;
  readonly amount: string;
}

/** 普通 ERC-20 的提交前闸：模拟到账 system tx 的 `transfer(master, amount)`（FINDINGS 结论 5）。 */
async function linkedTransferGate(
  io: FundsIo,
  rpcUrl: string,
  asset: CoreEvmTransferAsset,
  master: Address,
  amount: string,
): Promise<CoreEvmTransferGateBlock | null> {
  const simulation = await io.simulateLinkedTransfer(
    rpcUrl,
    coreEvmTransferFlowAsset(asset),
    master,
    toEvmTransferUnits(asset, amount),
  );
  return simulation === "clear" ? null : "linkedTransferReverts";
}

export function useCoreEvmTransfer({
  asset,
  coreBalance,
  coreHypeBalance,
  refreshCoreBalances,
  initialDirection = "coreToEvm",
}: UseCoreEvmTransferOptions): CoreEvmTransferControl {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const io = useFundsIo();
  const { masterWallet, nextMasterNonce } = useAccountContext();
  const transferFlow = useCoreEvmTransferFlow(masterWallet?.address);
  const [submitFailure, setSubmitFailure] = useState<CoreEvmTransferSubmitFailure | null>(null);
  const [gasRequest, setGasRequest] = useState<TransferVariables>({
    direction: initialDirection,
    amount: "",
  });
  const submissionPending = useRef(false);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  const evmBalancesQuery = useQuery({
    queryKey: [
      "funds",
      "core-evm",
      "balances",
      currentNetwork,
      masterWallet?.address,
      asset.tokenIndex,
      asset,
    ],
    enabled: masterWallet !== null && network.isCoreEvmTransferEnabled(),
    queryFn: () =>
      readHyperEvmBalances(io.createHyperEvmReader(network), masterWallet!.address, asset),
    refetchInterval: 15_000,
  });
  const evmGasAmount =
    gasRequest.amount.length > 0
      ? gasRequest.amount
      : new BigNumber(1).shiftedBy(-asset.transferableDecimals).toFixed();
  const createPreflight = (
    direction: CoreEvmTransferDirection,
    gasCostHype: BigNumber | undefined,
  ): CoreEvmTransferPreflight =>
    createCoreEvmTransferPreflight(
      asset,
      direction,
      {
        coreToken: coreBalance,
        coreHype: coreHypeBalance,
        evmToken: evmBalancesQuery.data?.token ?? null,
        evmHype: evmBalancesQuery.data?.hype ?? null,
      },
      gasCostHype,
    );
  const canQuoteEvmGas = createPreflight("evmToCore", undefined).canQuoteGas(evmGasAmount);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  const gasQuery = useQuery({
    queryKey: [
      "funds",
      "core-evm",
      "gas",
      currentNetwork,
      masterWallet?.address,
      asset.tokenIndex,
      gasRequest.direction,
      gasRequest.amount,
      evmGasAmount,
      asset,
    ],
    enabled:
      masterWallet !== null &&
      network.isCoreEvmTransferEnabled() &&
      (gasRequest.direction === "coreToEvm" || canQuoteEvmGas),
    queryFn: () => {
      const reader = io.createHyperEvmReader(network);
      return gasRequest.direction === "coreToEvm"
        ? quoteCoreToEvmGas(reader)
        : quoteEvmToCoreGas(reader, masterWallet!.address, asset, evmGasAmount);
    },
  });

  const preflight = (direction: CoreEvmTransferDirection) =>
    createPreflight(direction, gasQuery.data?.costHype);
  const validate = (direction: CoreEvmTransferDirection, amount: string) =>
    preflight(direction).validate(amount);

  const submissionFailed = (error: Error): CoreEvmTransferSubmitFailure => ({
    status: "failed",
    reason: "submissionFailed",
    error,
  });

  const mutation = useMutation({
    mutationKey: ["funds", "core-evm", "transfer", asset.tokenIndex],
    mutationFn: async ({ direction, amount }: TransferVariables) => {
      if (submissionPending.current) {
        return {
          submission: { status: "failed", reason: "duplicateSubmission" } as const,
          key: null,
        };
      }
      submissionPending.current = true;
      try {
        // kill switch 执行层复查：UI 投影（`isEnabled`）可能是缓存值 / 另一个壳的旧快照，
        // 紧急关闸后签名路径也必须 fail closed（SIGLA-1398 包 B）。
        if (!network.isCoreEvmTransferEnabled()) {
          return {
            submission: submissionFailed(new Error("Core ↔ HyperEVM transfer is disabled")),
            key: null,
          };
        }
        if (!masterWallet) {
          return { submission: submissionFailed(new Error("Master wallet not ready")), key: null };
        }
        const currentValidation = validate(direction, amount);
        if (!currentValidation.amount.valid || currentValidation.gas?.valid !== true) {
          return {
            submission: submissionFailed(new Error("Transfer preflight is not satisfied")),
            key: null,
          };
        }
        const key = coreEvmTransferFlowKey(currentNetwork, masterWallet.address);
        // 单名额：上一笔还没结束（另一个标签页 / 刚刷新恢复）时不发第二笔。
        if (coreEvmTransferFlowStore.getState().flows[key] !== undefined) {
          return {
            submission: { status: "failed", reason: "duplicateSubmission" } as const,
            key: null,
          };
        }
        const reader = io.createHyperEvmReader(network);
        const exchange = io.createExchange(network, masterWallet, nextMasterNonce);
        const store = coreEvmTransferFlowStore.getState();
        const runner = createCoreEvmTransferRunner({
          ...(asset.kind === "coreDepositWallet"
            ? {
                // USDC Spot→EVM 与 HyperEVM 提现同一条链上动作，共用提现的提交前闸（ADR-0159 决策 9）。
                readCoreToEvmGate: async () =>
                  hyperEvmWithdrawalGateBlock(
                    await io.readHyperEvmWithdrawalGate(network, masterWallet.address),
                  ),
              }
            : asset.kind === "erc20"
              ? {
                  readCoreToEvmGate: () =>
                    linkedTransferGate(
                      io,
                      network.getHyperEvmRpcUrl(),
                      asset,
                      masterWallet.address,
                      amount,
                    ),
                }
              : {}),
          submitCoreToEvm: async () => {
            await executeCoreToEvm(exchange, asset, amount);
          },
          submitEvmToCore: () =>
            executeEvmToCore(masterWallet, network.getHyperEvmChainId(), asset, amount, reader),
          flow: {
            begin: () =>
              store.begin(key, {
                direction,
                asset: coreEvmTransferFlowAsset(asset),
                amount: normalizeCoreEvmTransferAmount(asset, amount),
                master: masterWallet.address,
              }),
            submitted: (evmTxHash) =>
              store.dispatch(key, { type: "submitted", evmTxHash, submittedAt: Date.now() }),
            abandoned: () => store.dispatch(key, { type: "abandoned" }),
          },
        });
        const submission = await runner.run(direction);
        if (submission.status === "failed" && submission.reason === "gateBlocked") {
          console.warn(
            "[funds] HyperEVM transfer gate closed:",
            submission.block,
            submission.error,
          );
        }
        return { submission, key };
      } finally {
        submissionPending.current = false;
      }
    },
  });

  const submit = async (
    direction: CoreEvmTransferDirection,
    amount: string,
  ): Promise<CoreEvmTransferResult> => {
    setSubmitFailure(null);
    const { submission, key } = await mutation.mutateAsync({ direction, amount });
    if (submission.status === "failed") {
      setSubmitFailure(submission);
      return submission;
    }
    if (key === null) return { status: "ended" };
    const conclusion = await waitForCoreEvmTransferConclusion(key);
    if (conclusion === "arrived") {
      // 到账已由 Flow 判定：刷新失败不翻案。
      await Promise.allSettled([refreshCoreBalances(), evmBalancesQuery.refetch()]);
      return { status: "arrived" };
    }
    if (conclusion === "failed") return { status: "failed", reason: "evmReverted" };
    return { status: conclusion };
  };

  return {
    flow: transferFlow.flow,
    submitFailure,
    evmBalances: evmBalancesQuery.data,
    isBalancesLoading: evmBalancesQuery.isLoading,
    gasQuote: gasQuery.data,
    isGasLoading: gasQuery.isLoading || gasQuery.isFetching,
    // 重开弹窗 / sheet 是新实例：本实例没在提交，但账户上那一笔还在签名中，同样按进行中处理。
    isPending: mutation.isPending || transferFlow.flow?.phase === "signing",
    isEnabled: network.isCoreEvmTransferEnabled() && masterWallet !== null,
    sourceBalance: (direction) => preflight(direction).sourceBalance,
    maximum: (direction) => preflight(direction).maximum,
    validate,
    quoteGas: (direction, amount) => setGasRequest({ direction, amount }),
    submit,
    finish: () => {
      transferFlow.finish();
      setSubmitFailure(null);
    },
    endTracking: () => transferFlow.endTracking(),
    reset: () => setSubmitFailure(null),
  };
}
