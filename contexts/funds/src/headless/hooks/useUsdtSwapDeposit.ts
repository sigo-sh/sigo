/**
 * useUsdtSwapDeposit — USDT 兑换充值的 headless 入口（SIGLA-879，ADR-0145 决策 5）。
 *
 * 两壳共用：输入金额（USDT）→ 防抖取 LI.FI quote 供展示（预计到手 / 最坏到手 / 滑点）→
 * `submit` 走 {@link runUsdtSwapDeposit}（执行时**重取**新鲜 quote，展示用 quote 只作门）。
 * deposit 腿就是当前默认 USDC deposit route（HL `usdcRouting` + ADR-0106 安全门），与 USDC 表单同源。
 *
 * 签名阶段只有兑换自己的三步进度（approve / swap / deposit），不写 Deposit Flow；deposit 那一步 tx
 * 上链即以**实际 deposit 金额**（swap 后钱包 USDC 实测增量，不是 quote 估算）建一条 `crediting` Flow，
 * 之后的入账时间线、toast 与账本到账判定归 `useDepositFlow`（ADR-0155 决策 6）。前面几步失败不建 Flow。
 *
 * LI.FI 公共配额很紧（spike 实测 `ratelimit-limit: 75` / 2h），故 quote 防抖、不轮询、不自动重试。
 * 只在 mainnet 可用（`isAvailable`）；capability 发布门另在 `resolveFundingCapabilities`。
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import type { SessionWallet } from "@sigla/account";
import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import { UserSignedWriteError } from "@sigla/shared-kernel";

import {
  retryUsdtSwapDeposit,
  runUsdtSwapDeposit,
  type UsdtSwapDepositPorts,
} from "../../application/UsdtSwapDepositRunner";
import { depositFlowIntentFor } from "../../domain/deposit-flow/depositFlowIntent";
import { isUsdtSwapReleased } from "../../domain/funding-capability/resolveFundingCapabilities";
import { getDefaultFundingRoute, getFundingRoutes } from "../../domain/FundingRoute";
import { minimumDepositForRoute } from "../../domain/fundingRouteAmount";
import {
  toUsdtUnits,
  usdtSwapOutputCoversDeposit,
  validateUsdtSwapAmount,
  type UsdtSwapAmountIssue,
} from "../../domain/usdt-swap/usdtSwapAmount";
import {
  canRetryUsdtSwapDeposit,
  canStartUsdtSwapDeposit,
  IDLE_USDT_SWAP_DEPOSIT,
  usdtSwapDepositPhase,
  type UsdtSwapDepositPhase,
  type UsdtSwapDepositProgress,
} from "../../domain/usdt-swap/UsdtSwapDepositProgress";
import type { UsdtSwapQuote } from "../../domain/usdt-swap/UsdtSwapQuote";
import { executeDeposit } from "../../infrastructure/deposit/DepositExecutor";
import { UsdtSwapQuoteError } from "../../infrastructure/usdt-swap/LifiQuoteReader";
import { getUsdtSwapConfig } from "../../infrastructure/usdt-swap/usdtSwapConfig";
import { useFundsIo } from "../providers/fundsIo";
import { depositFlowKey, depositFlowStore } from "../stores/depositFlowStore";
import { useCctpDepositFee } from "./useCctpDepositFee";
import { useUsdcRouting } from "./useUsdcRouting";

const QUOTE_DEBOUNCE_MS = 500;

export type UsdtSwapQuoteStatus = "idle" | "loading" | "ready" | "unavailable" | "invalid";

export interface UseUsdtSwapDepositOptions {
  readonly wallet: SessionWallet | null;
  /** 用户输入的 USDT 金额（human 十进制串）。 */
  readonly amount: string;
  /** capability 的 USDT 最小额（`FundingCapability.minimum`）。 */
  readonly minimumUsdt: string;
  readonly enabled: boolean;
}

export interface UsdtSwapDepositControl {
  /** 当前网络是否支持（LI.FI 仅 mainnet）。 */
  readonly isAvailable: boolean;
  readonly usdtBalance: string | null;
  readonly usdtDecimals: number;
  readonly amountIssue: UsdtSwapAmountIssue | null;
  readonly quote: UsdtSwapQuote | null;
  readonly quoteStatus: UsdtSwapQuoteStatus;
  /** 当前 USDC deposit route 最小额；未知为 null（此时不给提交）。 */
  readonly depositMinimumUsdc: string | null;
  /** 展示 quote 的最坏到手额不够 deposit 最小额。 */
  readonly isOutputBelowDepositMinimum: boolean;
  readonly canSubmit: boolean;
  readonly isPending: boolean;
  readonly progress: UsdtSwapDepositProgress;
  readonly phase: UsdtSwapDepositPhase;
  /** swap 已确认、仅 deposit 失败 ⇒ 资金是钱包 USDC，可单独重试 deposit。 */
  readonly canRetryDeposit: boolean;
  /**
   * 兑换流程已动过钱包且尚未落定（进行中 / swap 未确认 / deposit 待重试或未确认 / 已提交）。此时壳必须
   * 锁住资产切换：切走会卸载进度，而 embedded 自动桥会在 USDC 分支下与本流程抢同一笔钱包 USDC。
   */
  readonly isFlowUnresolved: boolean;
  submit(): void;
  retryDeposit(): void;
  reset(): void;
}

function useDebouncedValue(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function quoteStatusOf(
  shouldQuote: boolean,
  isLoading: boolean,
  quote: UsdtSwapQuote | undefined,
  error: Error | null,
): UsdtSwapQuoteStatus {
  if (!shouldQuote) return "idle";
  if (quote !== undefined) return "ready";
  if (error !== null) {
    return error instanceof UsdtSwapQuoteError && error.kind === "invalid"
      ? "invalid"
      : "unavailable";
  }
  return isLoading ? "loading" : "idle";
}

export function useUsdtSwapDeposit({
  wallet,
  amount,
  minimumUsdt,
  enabled,
}: UseUsdtSwapDepositOptions): UsdtSwapDepositControl {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const io = useFundsIo();
  const config = getUsdtSwapConfig(currentNetwork);
  const active = enabled && config !== null && wallet !== null;
  const usdcRouting = useUsdcRouting(active).data;
  const route = getDefaultFundingRoute(getFundingRoutes(network, "deposit", usdcRouting));
  const fee = useCctpDepositFee(route, active);
  const cctpFeeUsdc = route.id === "cctp" ? (fee.data?.toFixed() ?? null) : null;
  const depositMinimumUsdc =
    route.id === "legacy-bridge" || cctpFeeUsdc !== null
      ? minimumDepositForRoute(route, cctpFeeUsdc).toFixed()
      : null;
  const usdc = { address: route.balance.tokenAddress, decimals: route.balance.decimals };

  const chain =
    active && config !== null && wallet !== null
      ? io.createUsdtSwapChain({
          wallet,
          rpcUrl: route.balance.rpcUrl,
          chainId: config.chainId,
          usdt: { address: config.usdtAddress, decimals: config.usdtDecimals },
          usdc,
        })
      : null;

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- chain 由 key 内的网络 + 钱包地址唯一派生（USDT 合约 / RPC 随网络固定）
  const balanceQuery = useQuery({
    queryKey: ["funds", "usdt-swap", "balance", currentNetwork, wallet?.address],
    queryFn: () => chain!.readUsdtBalance(),
    enabled: chain !== null,
    refetchInterval: 15_000,
  });
  const usdtBalance = balanceQuery.data?.toFixed() ?? null;

  const decimals = config?.usdtDecimals ?? 6;
  const amountIssue = validateUsdtSwapAmount(amount, minimumUsdt, usdtBalance, decimals);
  const debouncedAmount = useDebouncedValue(amount, QUOTE_DEBOUNCE_MS);
  // 余额未读到前不报价：否则超余额的输入会先白花一次 LI.FI 配额。
  const quotable =
    usdtBalance !== null &&
    validateUsdtSwapAmount(debouncedAmount, minimumUsdt, usdtBalance, decimals) === null;
  const shouldQuote = active && quotable;
  const fetchQuote = (human: string) =>
    io.readUsdtSwapQuote({
      config: config!,
      fromAddress: wallet!.address,
      fromAmountUnits: toUsdtUnits(human, decimals),
      usdc,
    });

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- fetchQuote 只闭包 key 内的网络 / 钱包 / USDC token / 金额
  const quoteQuery = useQuery<UsdtSwapQuote, Error>({
    queryKey: [
      "funds",
      "usdt-swap",
      "quote",
      currentNetwork,
      wallet?.address,
      usdc.address,
      debouncedAmount,
    ],
    queryFn: () => fetchQuote(debouncedAmount),
    enabled: shouldQuote,
    staleTime: 60_000,
    retry: false,
  });
  const quote = shouldQuote ? (quoteQuery.data ?? null) : null;
  const quoteStatus = quoteStatusOf(
    shouldQuote,
    quoteQuery.isLoading,
    quoteQuery.data,
    quoteQuery.error,
  );
  const isOutputBelowDepositMinimum =
    quote !== null && !usdtSwapOutputCoversDeposit(quote.toAmountMinUsdc, depositMinimumUsdc);

  const [progress, setProgress] = useState<UsdtSwapDepositProgress>(IDLE_USDT_SWAP_DEPOSIT);

  const ports = (): UsdtSwapDepositPorts => ({
    fetchQuote: () => fetchQuote(amount),
    readAllowance: (spender) => chain!.readAllowance(spender),
    sendApprove: (spender, units) => chain!.sendApprove(spender, units),
    sendSwap: (transaction) => chain!.sendSwap(transaction),
    waitForReceipt: (hash) => chain!.waitForReceipt(hash),
    readUsdcBalance: () => chain!.readUsdcBalance(),
    deposit: async (amountUsdc) => {
      const { txHash } = await executeDeposit({ wallet: wallet!, route, amountUsdc, cctpFeeUsdc });
      // 交接给 Deposit Flow：写在端口里而非组件回调里，表单（弹窗）已卸载时 deposit 上链照样建 Flow。
      depositFlowStore
        .getState()
        .recordSubmitted(
          depositFlowKey(currentNetwork, wallet!.address),
          depositFlowIntentFor(route, amountUsdc, cctpFeeUsdc, "wallet"),
          { txHash, submittedAt: Date.now() },
        );
    },
  });

  const mutation = useMutation({
    mutationKey: ["funds", "usdt-swap", "deposit"],
    mutationFn: (retry: boolean) => {
      // 发布门执行层复查（网络 + 白名单，与 capability 投影同一谓词）：canSubmit 之外的任何入口
      // 都不能在门关着时签名发出（SIGLA-1398 包 B）。
      const released = isUsdtSwapReleased({
        networkEnabled: network.isUsdtSwapEnabled(),
        allowlist: network.getUsdtSwapAllowlist(),
        account: wallet?.address ?? null,
      });
      if (!released || chain === null) {
        throw new UserSignedWriteError("preDispatch", "useUsdtSwapDeposit: swap is not released");
      }
      return retry
        ? retryUsdtSwapDeposit(ports(), progress, setProgress)
        : runUsdtSwapDeposit(ports(), {
            depositMinimumUsdc,
            // canSubmit 已保证提交时展示中的 quote 存在。
            acceptedMinimumUsdc: quote!.toAmountMinUsdc,
            onProgress: setProgress,
          });
    },
    onSettled: () => balanceQuery.refetch(),
  });

  const phase = usdtSwapDepositPhase(progress);
  const canSubmit =
    chain !== null &&
    amountIssue === null &&
    debouncedAmount === amount &&
    quote !== null &&
    !isOutputBelowDepositMinimum &&
    depositMinimumUsdc !== null &&
    !mutation.isPending &&
    canStartUsdtSwapDeposit(progress);

  return {
    isAvailable: config !== null,
    usdtBalance,
    usdtDecimals: decimals,
    amountIssue,
    quote,
    quoteStatus,
    depositMinimumUsdc,
    isOutputBelowDepositMinimum,
    canSubmit,
    isPending: mutation.isPending,
    progress,
    phase,
    canRetryDeposit: canRetryUsdtSwapDeposit(progress) && !mutation.isPending,
    isFlowUnresolved: mutation.isPending || !canStartUsdtSwapDeposit(progress),
    submit: () => {
      if (canSubmit) mutation.mutate(false);
    },
    retryDeposit: () => {
      if (canRetryUsdtSwapDeposit(progress) && !mutation.isPending) mutation.mutate(true);
    },
    reset: () => {
      if (!mutation.isPending) setProgress(IDLE_USDT_SWAP_DEPOSIT);
    },
  };
}
