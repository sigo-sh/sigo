// 账户摘要读契约（SIGLA-506）—— 把「账户模式摘要 + 交易余额 + 账户价值历史」三个来源的读状态
// 归约成**一个可穷尽的判别联合**，供各壳一次性消费。
//
// 🔒 为什么归约要落在 application 而不是各壳：缺失切片被壳各自解释成 `--` / `0` / `Low risk` 时，
// 用户读到的是「账户很健康」而不是「数据没到」。判别在这里做一次，壳就只能渲染它被告知的状态。
//
// 状态语义（Agent Brief 的五态，按 CONTEXT.md「Current Equity Snapshot」的 fail-closed 规则）：
//   loading      —— 当前身份/模式尚无成功快照，且**必需**切片仍在路上；不出任何金融结论。
//   ready        —— 必需切片已构成同一身份/模式下的一致快照；真实零余额走这里，显示合法零值。
//   degraded     —— 有一致快照，但有切片失败或整份快照是上次成功值（stale）；失败切片保持 unavailable。
//   error        —— 可恢复失败且当前无任何可安全展示的快照；带 Retry。
//   unavailable  —— 非瞬时前提不满足（无 read identity / 模式读不出且不是失败）；不给永远无效的 Retry。
//
// 快照身份 = 钱包 + 账户模式：任一变化都由调用方重新构造输入，旧值不得沿用（禁跨钱包/跨模式拼接）。
import type BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";

import {
  tradingEquityFromAccountModeSummary,
  type AccountModeSummary,
  type ReadyAccountModeSummary,
} from "../domain/AccountModeSummary";
import {
  stakingEquityUsdc,
  type StakingHoldings,
} from "../domain/calculators/StakingEquityCalculator";
import type { PortfolioHistorySnapshot } from "../domain/PortfolioHistory";
import {
  earnCountsTowardTotalEquity,
  sumVaultEquity,
  type VaultEquityInput,
} from "../domain/PortfolioOverview";

/** 账户摘要的可失败读切片（错误/降级按切片说清是哪一块，不整屏一刀切）。 */
export type AccountSummarySlice = "tradingBalances" | "accountHistory" | "accountModeSummary";

/** 单个切片的三态：loading 与 unavailable 必须可区分，否则壳只能靠 `data === undefined` 猜。 */
export type AccountSummarySliceRead<T> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: T }
  | { readonly status: "unavailable" };

/**
 * 账户摘要的 balances 切片（SIGLA-793 起）：[[Total Equity]]（Trading + Vault + Earn + Staking，
 * 与 Home 屏 `PortfolioOverview.totalEquityUsdc` 逐位同口径，ADR-0170）+ 下单额度两行（仅交易
 * 余额来源）。四条来源（交易余额 / Vault 权益 / Earn Balance / Staking）任一未知，整片判
 * unavailable——不吐「trading-only」的部分合计冒充 Total Equity。例外：Portfolio Margin 下 Earn
 * 不是应计切片（SIGLA-1159），其缺失 / 报错不影响本片。
 */
export interface AccountSummaryBalances {
  readonly totalEquityUsdc: BigNumber;
  readonly availableMarginUsdc: BigNumber;
  readonly marginInUseUsdc: BigNumber;
}

export interface AccountSummarySnapshot {
  readonly identity: Address;
  readonly mode: AccountAbstractionMode;
  readonly modeSummary: ReadyAccountModeSummary;
  readonly balances: AccountSummarySliceRead<AccountSummaryBalances>;
  /** ready + 空数组 = 真的没有历史；unavailable = 读失败，两者不得互相冒充。 */
  readonly history: AccountSummarySliceRead<ReadonlyArray<PortfolioHistorySnapshot>>;
}

/** Retry 只在可恢复状态出现；`isRetrying` 是单飞标记（重试中再点不得二次触发）。 */
export interface AccountSummaryRecovery {
  readonly retry: () => void;
  readonly isRetrying: boolean;
}

export type AccountSummaryRead =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | ({ readonly kind: "error" } & AccountSummaryRecovery)
  | { readonly kind: "ready"; readonly snapshot: AccountSummarySnapshot }
  | ({
      readonly kind: "degraded";
      readonly snapshot: AccountSummarySnapshot;
      /** 读失败的切片；空数组 + `isStale` = 整份快照可用但刷新失败。 */
      readonly unavailableSlices: ReadonlyArray<AccountSummarySlice>;
      readonly isStale: boolean;
    } & AccountSummaryRecovery);

export interface AccountSummaryReadInput {
  readonly identity: Address | undefined;
  readonly mode: AccountAbstractionMode | undefined;
  /** 账户模式摘要投影（`useAccountModeSummary` 的判别联合）。 */
  readonly modeSummary: AccountModeSummary;
  /** 账户模式本身读失败：React Query 留着上一份 mode，故有快照时是 stale。 */
  readonly modeIsError: boolean;
  /**
   * 摘要的估值 / 风险输入读失败：投影会把依赖它们的字段整片置 undefined（卡片印 `--`），
   * 值并没有被留下来，故这是 **unavailable 切片**而不是 stale——两者混同会让降级横幅
   * 说出「显示上一次成功加载的数值」这种假话。
   */
  readonly modeInputsIsError: boolean;
  /**
   * 下单额度两行（仅交易余额来源，perps `useAccountSummary`）。[[Trading Equity]] 分量**不**
   * 从这里取——它由 `modeSummary` 按模式判别派生（{@link tradingEquityFromAccountModeSummary}），
   * 与 Home 屏 `buildPortfolioOverview` 同一份判据，两屏才能对同一账户逐位相等。
   */
  readonly availableMarginUsdc: BigNumber | undefined;
  readonly marginInUseUsdc: BigNumber | undefined;
  readonly marginIsError: boolean;
  /** Vault 权益（SIGLA-793 新来源，与 `usePortfolioOverview` 同一条 `useVaultEquities`）。 */
  readonly vaultEquities: ReadonlyArray<VaultEquityInput> | undefined;
  readonly vaultEquitiesIsError: boolean;
  /** Earn Balance（SIGLA-793 新来源，与 `usePortfolioOverview` 同一条 `useSpotEarnBalance`）。 */
  readonly earnBalanceUsdc: BigNumber | undefined;
  readonly earnBalanceIsError: boolean;
  /** Staking 账户三段 HYPE（ADR-0170 新来源，与 `usePortfolioOverview` 同一条 `useStakingSummary`）。 */
  readonly stakingHoldings: StakingHoldings | undefined;
  readonly stakingIsError: boolean;
  /** HYPE/USDC mark：与 `modeSummary` 估 spot HYPE 同一个估值器同一帧。 */
  readonly hypeMarkUsdc: BigNumber | undefined;
  readonly history: ReadonlyArray<PortfolioHistorySnapshot> | undefined;
  readonly historyIsError: boolean;
  readonly recovery: AccountSummaryRecovery;
}

function isReadySummary(summary: AccountModeSummary): summary is ReadyAccountModeSummary {
  return summary.kind !== "loading" && summary.kind !== "unavailable";
}

function resolveSlice<T>(value: T | undefined, isError: boolean): AccountSummarySliceRead<T> {
  if (value !== undefined) return { status: "ready", value };
  return isError ? { status: "unavailable" } : { status: "loading" };
}

/**
 * balances 切片 = [[Trading Equity]]（按模式从 `modeSummary` 派生）+ Vault 权益 + Earn Balance
 * + Staking USD 估值（ADR-0170）的判别联合（ADR-0138 决策 3），外加下单额度两行：任一未知 ⇒
 * 整片 `unavailable`，不吐「trading-only」的部分合计冒充 [[Total Equity]]。全齐 ⇒ `ready`，
 * `totalEquityUsdc` 才在这里合成一次。modeSummary 的估值 / 风险输入失败会让 Trading Equity 分量一并未知——
 * 这是新耦合（SIGLA-793 前 tradingBalances 与 modeSummary 互相独立），但换口径后 Trading Equity
 * 本就来自 modeSummary，两者共失败才如实反映数据依赖，不是回归。
 */
function resolveBalancesSlice(
  input: AccountSummaryReadInput,
  modeSummary: ReadyAccountModeSummary,
): {
  readonly slice: AccountSummarySliceRead<AccountSummaryBalances>;
  readonly isError: boolean;
} {
  const tradingEquityUsdc = tradingEquityFromAccountModeSummary(modeSummary);
  const vaultEquityUsdc =
    input.vaultEquities === undefined ? undefined : sumVaultEquity(input.vaultEquities);
  // Vault 数组已到但求和失败（非有限数）与来源报错同等对待——不把损坏数据当零。
  const vaultUnknown =
    input.vaultEquitiesIsError ||
    (input.vaultEquities !== undefined && vaultEquityUsdc === undefined);
  // 持有 HYPE 而 HYPE 价未到帧时 staking 估值暂缺：不是失败，跟交易余额一起等（不出部分合计）。
  const stakingEquity =
    input.stakingHoldings === undefined
      ? undefined
      : stakingEquityUsdc(input.stakingHoldings, input.hypeMarkUsdc);
  // PM 下 Earn 不是应计切片：它缺失 / 报错都不得挡住 Total Equity（判据见 earnCountsTowardTotalEquity）。
  const earnAccrues = earnCountsTowardTotalEquity(input.mode);
  const earnIsError = earnAccrues && input.earnBalanceIsError;
  const isError =
    input.modeInputsIsError ||
    input.marginIsError ||
    vaultUnknown ||
    earnIsError ||
    input.stakingIsError;

  const ready =
    tradingEquityUsdc !== undefined &&
    input.availableMarginUsdc !== undefined &&
    input.marginInUseUsdc !== undefined &&
    vaultEquityUsdc !== undefined &&
    (!earnAccrues || input.earnBalanceUsdc !== undefined) &&
    stakingEquity !== undefined;

  if (!ready)
    return { isError, slice: isError ? { status: "unavailable" } : { status: "loading" } };

  return {
    isError,
    slice: {
      status: "ready",
      value: {
        totalEquityUsdc: tradingEquityUsdc
          .plus(vaultEquityUsdc)
          .plus(earnAccrues ? (input.earnBalanceUsdc ?? 0) : 0)
          .plus(stakingEquity),
        availableMarginUsdc: input.availableMarginUsdc,
        marginInUseUsdc: input.marginInUseUsdc,
      },
    },
  };
}

export function resolveAccountSummaryRead(input: AccountSummaryReadInput): AccountSummaryRead {
  // 无 read identity 是非瞬时前提，不是请求失败——给 Retry 等于给一个永远无效的按钮。
  if (input.identity === undefined) return { kind: "unavailable" };

  const { modeSummary, mode, recovery } = input;
  if (!isReadySummary(modeSummary) || mode === undefined) {
    // 无快照时才谈 error：失败优先于 loading，否则失败会被永久转圈掩盖。
    if (input.modeIsError || input.modeInputsIsError) return { kind: "error", ...recovery };
    if (modeSummary.kind === "loading") return { kind: "loading" };
    return { kind: "unavailable" };
  }

  const { slice: balances, isError: balancesIsError } = resolveBalancesSlice(input, modeSummary);
  const history = resolveSlice(input.history, input.historyIsError);
  const unavailableSlices: ReadonlyArray<AccountSummarySlice> = [
    ...(balances.status === "unavailable" ? (["tradingBalances"] as const) : []),
    ...(history.status === "unavailable" ? (["accountHistory"] as const) : []),
    ...(input.modeInputsIsError ? (["accountModeSummary"] as const) : []),
  ];
  // stale = 有值但最近一次刷新失败（React Query 保留上一份成功数据）。整份保留 + 明确标记，
  // 不拿新旧来源拼一份，也不把旧值当新值。
  const isStale =
    input.modeIsError ||
    (balances.status === "ready" && balancesIsError) ||
    (history.status === "ready" && input.historyIsError);

  // 交易余额是必需切片：它没到之前整块保持 loading，不让 Account value 先印一个 `--`。
  // 但只有在**没有已知失败**时才转圈——否则一个挂住的必需 query 会把 error 永久掩盖成加载中。
  if (balances.status === "loading" && unavailableSlices.length === 0 && !isStale) {
    return { kind: "loading" };
  }

  const snapshot: AccountSummarySnapshot = {
    identity: input.identity,
    mode,
    modeSummary,
    balances,
    history,
  };

  if (unavailableSlices.length === 0 && !isStale) return { kind: "ready", snapshot };
  return { kind: "degraded", snapshot, unavailableSlices, isStale, ...recovery };
}
