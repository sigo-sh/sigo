// 账户摘要聚合读（SIGLA-506，SIGLA-793 并入 Vault + Earn，SIGLA-789 并入 Staking）—— 各壳消费的**唯一**入口：
// 一次拿到快照 + 状态 + Retry，外加整份快照的手势刷新通道。
//
// 归约规则全在 `application/accountSummaryRead.ts`（纯函数、可单测）；本 hook 只做四件事：
// 接线六个来源、把它们的 query 状态翻成契约输入、管住 Retry 的单飞、发布手势刷新。
//
// 🔒 读与刷**同出一份接线**（SIGLA-909）：曾经是读、刷两个 hook，屏上读源组件与子视图各接一遍，
// 同一屏双份订阅、每帧两份投影——Portfolio 静置时 40% 的渲染耗时就花在这第二份上。
import { useRef, useState } from "react";

import { useAccountSummary } from "@sigla/perps";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import { useSpotEarnBalance, useSpotUsdcValuation } from "@sigla/spot";
import { useStakingSummary } from "@sigla/staking";
import { useVaultEquities } from "@sigla/vaults";

import {
  resolveAccountSummaryRead,
  type AccountSummaryRead,
} from "../../application/accountSummaryRead";
import { hypeUsdcMark } from "../../domain/calculators/StakingEquityCalculator";
import { useAccountModeSummaryRead } from "./useAccountModeSummary";
import { usePortfolioHistory } from "./usePortfolioHistory";
import { usePullRefreshFlight, type PullRefreshFlight } from "./usePullRefreshFlight";

/** 用户显式手势（下拉刷新）的整份账户摘要重取通道。 */
export type AccountSummaryRefresh = PullRefreshFlight;

/** 屏级读源：读契约 + 手势刷新通道，出自同一份来源接线。 */
export interface AccountSummarySource {
  readonly read: AccountSummaryRead;
  readonly refresh: AccountSummaryRefresh;
}

/**
 * 六条来源的接线（Vault 权益 + Earn Balance 是 SIGLA-793 并进的两条新来源，即 [[Total Equity]]
 * 的另两个分量，与 `usePortfolioOverview` 现用的同两条 hook，同收 `ScreenDemand`。Staking 是
 * SIGLA-789 并进的第四个分量（ADR-0170）；HYPE 价取 `useAccountModeSummaryRead` 估 spot 余额的
 * 同一个估值器（同帧同身份），一个总额里同一个币只有一个价）。
 *
 * 「摘要由哪几条组成」只有这一个答案：读契约与手势刷新都从这里取，不会漂成「刷了一半」。
 */
export function useAccountSummarySource(
  user: Address | undefined,
  demand: MarketDataDemand,
): AccountSummarySource {
  const modeRead = useAccountModeSummaryRead(user, demand);
  const account = useAccountSummary(user, demand);
  const history = usePortfolioHistory(user);
  const vaults = useVaultEquities(user, demand);
  const earn = useSpotEarnBalance(user, demand);
  const staking = useStakingSummary(user, demand);
  const hypeMarkUsdc = hypeUsdcMark(useSpotUsdcValuation(demand));

  // 手势刷新通道（SIGLA-642，SIGLA-793 扩至 7 条，SIGLA-789 扩至 8 条）：账户模式 + 模式输入
  // （spot 余额 / perps 账户风险 / outcome universe）+ 交易余额 + 账户价值历史 + Vault 权益
  // + Earn Balance + Staking。
  // 🔒 只刷这几条，**不扇出**到账户活动（挂单 / 成交 / 三张历史表各有自己的通道）。
  // 🔒 单飞与转圈都取「这一发手势有没有落地」（`usePullRefreshFlight`），不是「任一 query 在飞」——
  //    后者会被后台轮询（账户 WS 断线时 5s、spot 60s）顶成静默 no-op，正好在最该能手动刷的时候失灵。
  //    一条来源失败不挡其余：allSettled，成败仍由各来源自己的读状态去说。
  const refresh = usePullRefreshFlight(() =>
    Promise.allSettled([
      modeRead.refreshInputs(),
      account.refetch(),
      history.refetch(),
      vaults.refetch(),
      earn.refetch(),
      staking.refetch(),
    ]),
  );

  // 单飞令牌只取 read identity。账户模式**不能**进令牌：重试途中模式那一路先回来时
  // `mode` 会从 undefined 翻成已定义，令牌跟着变 → 标记提前解除、按钮重新可点，
  // 剩下两路还在飞就被点出第二波重取。（模式变化本就由 modeSummary 判别整份换快照。）
  const token = user;
  const [pendingRetryToken, setPendingRetryToken] = useState<Address>();
  // 重入守卫读 ref 而不是渲染期 state：同一个闭包在重渲染前被连点两次时 state 还是旧值。
  const pendingRetryRef = useRef<Address>(undefined);
  const isRetrying = token !== undefined && pendingRetryToken === token;

  // 只重取当前失败的来源：成功的切片跟着抖会把一份一致快照拆成新旧混合。
  const retry = () => {
    if (token === undefined || pendingRetryRef.current === token) return;
    pendingRetryRef.current = token;
    setPendingRetryToken(token);
    void Promise.allSettled([
      modeRead.modeIsError || modeRead.inputsIsError ? modeRead.refetch() : undefined,
      account.isError ? account.refetch() : undefined,
      history.isError ? history.refetch() : undefined,
      vaults.isError ? vaults.refetch() : undefined,
      earn.isError ? earn.refetch() : undefined,
      staking.isError ? staking.refetch() : undefined,
    ]).then(() => {
      // 失败后仍要回到可再次 Retry 的状态，故无论成败都清标记（成功与否由各来源状态自己说）。
      if (pendingRetryRef.current === token) pendingRetryRef.current = undefined;
      setPendingRetryToken((current) => (current === token ? undefined : current));
    });
  };

  // 快照身份守卫：WS 会把账户帧写进 query cache，切钱包那一帧可能仍是上一位用户的。
  const currentAccount = account.data?.address === user ? account.data : undefined;

  // eslint-disable-next-line react-hooks/refs -- `retry` 只在事件回调里解引用 `pendingRetryRef`；这里只是把闭包放进返回值，渲染期不读它
  const read = resolveAccountSummaryRead({
    identity: user,
    mode: modeRead.mode,
    modeSummary: modeRead.summary,
    modeIsError: modeRead.modeIsError,
    modeInputsIsError: modeRead.inputsIsError,
    availableMarginUsdc: currentAccount?.availableToTrade,
    marginInUseUsdc: currentAccount?.totalMarginUsed,
    marginIsError: account.isError,
    vaultEquities: vaults.data,
    vaultEquitiesIsError: vaults.isError,
    earnBalanceUsdc: earn.balanceUsdc,
    earnBalanceIsError: earn.isError,
    stakingHoldings: staking.data,
    stakingIsError: staking.isError,
    hypeMarkUsdc,
    history: history.data,
    historyIsError: history.isError,
    recovery: { retry, isRetrying },
  });
  return { read, refresh };
}
