/**
 * useUsdcWithdraw — CCTP / Legacy 两条 Arbitrum route 的 USDC 提现会话（两壳宿主唯一入口）。
 *
 * 收进来的是两壳宿主此前各写一份、已漂移的编排：
 * - Circle 报价 → {@link fundingRouteQuote}（费用 / 最低额 / 净额只判一次）；
 * - mode-aware 可提上限（unified = spot 口径，分离 = perp + spot）向下量化，**未解析即 null**——
 *   不铺一张 max=0 的死表单（此前 web 量化成 0）；
 * - 提交守卫与 `mutate` 时刻的资金口径快照；
 * - 执行计划进度（一签 / 两签）；
 * - 写后回读：`afterWrite` 必填并挂在 mutation 上，成功与失败都调（此前 web 漏接，重试会按陈旧
 *   withdrawable 重复 spot→perp 划转）。
 *
 * funds 不依赖 perps：账户摘要按结构子集 {@link WithdrawableAccount} 入参（perps `AccountSummary`
 * 天然满足），壳把读模型原样传进来。回读由壳注入（portfolio 的 `useRefreshAccountBalances`），
 * 因为 perps / spot / portfolio 三份读都不归 funds。
 *
 * 签名链路零改动：执行仍是 `useWithdraw` → `executeWithdraw`，本 hook 只决定「何时、以什么快照」调它。
 */
import { useState } from "react";
import type { UseMutationResult } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { useAccountContext } from "@sigla/account";
import type { Address, NumericInput } from "@sigla/shared-kernel";

import {
  fundingRouteQuote,
  type FundingRouteQuote,
} from "../../../domain/funding-quote/fundingRouteQuote";
import type { FundingRoute } from "../../../domain/FundingRoute";
import { quantizeWithdrawMaximum } from "../../../domain/withdraw/withdrawAmount";
import type { WithdrawProgress } from "../../../infrastructure/withdraw/WithdrawExecutor";
import { useCctpWithdrawFee } from "../useCctpWithdrawFee";
import { useWithdraw, type WithdrawSubmission, type WithdrawVars } from "./useWithdraw";

/** 提现所需的账户摘要结构子集（perps `AccountSummary` 满足）。 */
export interface WithdrawableAccount {
  /** perp 口径可提（clearinghouseState.withdrawable）。 */
  readonly withdrawable: NumericInput;
  /** 按账户模式取的可提总额（unified 不能再加 perp withdrawable，会重复计算）。 */
  readonly maxWithdrawableForMode: (isUnified: boolean) => NumericInput;
}

export interface UseUsdcWithdrawOptions {
  /** 宿主保证是 CCTP / Legacy；HyperEVM route 走 `useHyperEvmWithdraw`（此时本 hook 报价恒 null）。 */
  readonly route: FundingRoute;
  /** 关闭 Circle 报价轮询（弹窗关闭时）；缺省开。 */
  readonly enabled?: boolean;
  /** 账户摘要；未就绪传 undefined。 */
  readonly account: WithdrawableAccount | undefined;
  /** 统一余额账户；账户模式未解析传 null（不猜默认模式、不放行签名）。 */
  readonly isUnified: boolean | null;
  /** 写后回读（必填，同 `useWithdraw` 的 afterWrite：成败都调）。 */
  readonly afterWrite: () => void;
}

export interface UsdcWithdraw {
  /** null = 报价未就绪（CCTP 费未到 / 非本 hook 的 route）；表单据此 fail closed。 */
  readonly quote: FundingRouteQuote | null;
  /** CCTP 报价在途（宿主据此铺骨架，避免按「…」最低额排版后跳动）。 */
  readonly isQuoteResolving: boolean;
  readonly quoteError: Error | null;
  /** 已量化的 mode-aware 可提上限；账户摘要或模式未解析为 null。 */
  readonly maxUsdc: BigNumber | null;
  readonly pending: boolean;
  readonly error: Error | null;
  /** 上次提交的变量（拒签回到表单时带回金额与目的地）。 */
  readonly variables: WithdrawVars | undefined;
  /** 进行中的执行计划步骤；非 pending 恒 null。 */
  readonly progress: WithdrawProgress | null;
  /** 守卫后提交：读态未就绪 / 签名者未就绪 / 已在途一律不发。 */
  readonly submit: (amountUsdc: string, destination: Address) => void;
  /** 清掉上一轮进行态；进行中不 reset（会摘掉观察者，之后的拒签错误就收不到了）。 */
  readonly reset: () => void;
}

export type WithdrawMutation = UseMutationResult<WithdrawSubmission, Error, WithdrawVars>;

/** 会话编排的输入源（真实 hook 与 `/testing` 替身各自提供）。 */
export interface UsdcWithdrawSources {
  readonly fee: {
    readonly data: BigNumber | null | undefined;
    readonly isPending: boolean;
    readonly error: Error | null;
  };
  readonly withdraw: Pick<
    WithdrawMutation,
    "mutate" | "reset" | "isPending" | "error" | "variables"
  >;
  readonly walletReady: boolean;
  readonly progress: WithdrawProgress | null;
  readonly clearProgress: () => void;
}

/** 执行计划进度态（真实 hook 与 `/testing` 替身共用同一份）。 */
export function useWithdrawProgress(): {
  readonly progress: WithdrawProgress | null;
  readonly onProgress: (progress: WithdrawProgress) => void;
  readonly clear: () => void;
} {
  const [progress, setProgress] = useState<WithdrawProgress | null>(null);
  return { progress, onProgress: setProgress, clear: () => setProgress(null) };
}

/** CCTP 报价的 wire 串（`useWithdraw` / executor 收它）；未到为 null。 */
export function cctpWithdrawFeeUsdc(fee: UsdcWithdrawSources["fee"]): string | null {
  return fee.data?.toFixed() ?? null;
}

/** 会话编排（纯）：读源 → 报价 / 上限 / 守卫提交。 */
export function composeUsdcWithdraw(
  options: Pick<UseUsdcWithdrawOptions, "route" | "account" | "isUnified">,
  sources: UsdcWithdrawSources,
): UsdcWithdraw {
  const { route, account, isUnified } = options;
  const { fee, withdraw } = sources;
  const maxUsdc =
    account !== undefined && isUnified !== null
      ? quantizeWithdrawMaximum(account.maxWithdrawableForMode(isUnified))
      : null;
  return {
    quote: fundingRouteQuote(route, "withdraw", cctpWithdrawFeeUsdc(fee)),
    isQuoteResolving: route.id === "cctp" && fee.isPending,
    quoteError: fee.error,
    maxUsdc,
    pending: withdraw.isPending,
    error: withdraw.error,
    variables: withdraw.variables,
    progress: withdraw.isPending ? sources.progress : null,
    submit: (amountUsdc, destination) => {
      if (
        account === undefined ||
        isUnified === null ||
        maxUsdc === null ||
        !sources.walletReady ||
        withdraw.isPending
      ) {
        return;
      }
      withdraw.mutate({
        amountUsdc,
        // 宿主已过格式 / 协议地址校验与制裁闸（内嵌钱包），或即已连钱包（外部钱包）。
        destination,
        balances: { perpWithdrawable: account.withdrawable, maxWithdrawableUsdc: maxUsdc },
        isUnified,
      });
    },
    reset: () => {
      if (!withdraw.isPending) withdraw.reset();
      sources.clearProgress();
    },
  };
}

export function useUsdcWithdraw({
  route,
  enabled = true,
  account,
  isUnified,
  afterWrite,
}: UseUsdcWithdrawOptions): UsdcWithdraw {
  const progress = useWithdrawProgress();
  const { masterWallet } = useAccountContext();
  const fee = useCctpWithdrawFee(route, enabled);
  const withdraw = useWithdraw({
    route,
    cctpFeeUsdc: cctpWithdrawFeeUsdc(fee),
    onProgress: progress.onProgress,
    afterWrite,
  });
  return composeUsdcWithdraw(
    { route, account, isUnified },
    {
      fee,
      withdraw,
      walletReady: masterWallet !== null,
      progress: progress.progress,
      clearProgress: progress.clear,
    },
  );
}
