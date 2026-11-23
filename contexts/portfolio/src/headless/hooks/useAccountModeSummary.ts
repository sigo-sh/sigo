import { useAccountMode, type AccountAbstractionMode } from "@sigla/account";
import { useOutcomeUniverse } from "@sigla/outcome";
import { usePerpsAccountRisk } from "@sigla/perps";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import {
  useRefreshSpotAccount,
  useSpotAccountMargin,
  useSpotBalanceList,
  useSpotLendingSupplies,
  useSpotUsdcValuation,
} from "@sigla/spot";

import { accountModeSummaryProjectorFor } from "../../application/accountModeSummaryProjection";
import type { AccountModeSummary } from "../../domain/AccountModeSummary";

/**
 * 账户模式摘要 + 它自己的读状态（SIGLA-506）。
 *
 * `useAccountModeSummary` 只发布投影，把「读失败了没 / 怎么重取」吞掉——壳因而无法区分
 * 「这个账户没有该字段」与「这一片没读回来」。聚合读契约要判 error / degraded / Retry，
 * 就必须拿到这两样，故本 hook 是投影 + 读状态的完整发布口，`useAccountModeSummary` 退化成它的投影视图。
 *
 * 🔒 它**不出 `.` 门**（ADR-0129 决策 4）：出门的是 `useAccountModeSummary`（单值）与
 * `useAccountSummarySource`（SIGLA-506 的聚合读契约）。本类型只在 context 内部把接线复用一次——
 * 若拆成三个对外 hook，同时要三样的聚合读就得把四条来源各接三遍，反而更糟。
 */
export interface AccountModeSummaryRead {
  readonly summary: AccountModeSummary;
  /** 快照身份的一半（另一半是 read identity）：模式变了旧快照即整份作废。 */
  readonly mode: AccountAbstractionMode | undefined;
  /** 账户模式本身读失败。React Query 留着上一份 mode，故有快照时它意味着 stale。 */
  readonly modeIsError: boolean;
  /**
   * 估值 / 风险输入（spot / perps risk / outcome）读失败。它们一失败，投影就把依赖字段
   * 整片置 undefined——值没留下来，故对聚合契约而言这是 unavailable 切片，不是 stale。
   */
  readonly inputsIsError: boolean;
  /** 只重取当前处于失败态的来源（成功的切片不跟着抖）。 */
  readonly refetch: () => Promise<void>;
  /**
   * 重取本摘要的**全部**输入（模式 + spot 余额 + perps 账户风险 + outcome universe），
   * 不只失败那条——手势刷新（下拉）问的是「这份快照现在是不是最新的」。与上面 `refetch`
   * 的定向 Retry 分工见 CONTEXT.md 的「账户摘要手势刷新」。
   */
  readonly refreshInputs: () => Promise<unknown>;
}

export function useAccountModeSummary(
  user: Address | undefined,
  demand: MarketDataDemand,
): AccountModeSummary {
  return useAccountModeSummaryRead(user, demand).summary;
}

export function useAccountModeSummaryRead(
  user: Address | undefined,
  demand: MarketDataDemand,
): AccountModeSummaryRead {
  const mode = useAccountMode(user, demand);
  const perps = usePerpsAccountRisk(user, demand);
  const spot = useSpotBalanceList(user, demand);
  const margin = useSpotAccountMargin(user, demand);
  const valuation = useSpotUsdcValuation(demand);
  const lendingSupplies = useSpotLendingSupplies(user !== undefined);
  const refreshSpot = useRefreshSpotAccount(user);
  const outcome = useOutcomeUniverse(demand);

  const inputsIsError = spot.isError || perps.isError || outcome.isError;
  const refetch = async () => {
    await Promise.all([
      mode.isError ? mode.refetch() : undefined,
      spot.isError ? refreshSpot() : undefined,
      perps.isError ? perps.refetch() : undefined,
      outcome.isError ? outcome.refetch() : undefined,
    ]);
  };
  // 手势刷新：模式 + 三条模式输入全刷。perps 账户风险的帧走 WS（只有 DEX 名单那条 query
  // 能重取）。一条失败不挡其余，故 allSettled。
  const refreshInputs = () =>
    Promise.allSettled([mode.refetch(), refreshSpot(), perps.refetch(), outcome.refetch()]);
  const read = (summary: AccountModeSummary): AccountModeSummaryRead => ({
    summary,
    mode: mode.data,
    modeIsError: mode.isError,
    inputsIsError,
    refetch,
    refreshInputs,
  });

  if (user === undefined) return read({ kind: "unavailable" });
  if (mode.isLoading) return read({ kind: "loading" });
  if (mode.isError || mode.data === undefined) return read({ kind: "unavailable" });

  // 🔴 派生在投影层，不在 hook 函数体：输入身份全不变就直接交回上一份成品（连身份都不变）。
  // 这条是 ADR-0129 决策 3 的落点——`buildAccountModeSummary` 不再被任何 hook 直接调用。
  return read(
    accountModeSummaryProjectorFor(user)({
      mode: mode.data,
      spotUnavailable: spot.isLoading || spot.isError,
      // 🔴 outcome 估值吃 mark（实时市场数据）：meta 已恢复而 live 未到也算不可用，不拿缺省值去算。
      outcomeUnavailable: outcome.isLoading || outcome.isMarketDataLoading || outcome.isError,
      balances: spot.balances,
      valuation,
      outcomeMarkets: outcome.markets,
      perpsDexes: perps.data,
      portfolioMarginRatio: margin.portfolioMarginRatio,
      usdcToken: margin.usdcToken,
      portfolioBorrowRatios: margin.portfolioBorrowRatios,
      lendingSupplies,
    }),
  );
}
