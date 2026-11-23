import type { AccountSummary, PerpsDexAccountRisk } from "@sigla/perps/server";
import {
  buildAccountModeSummary,
  buildTradePortfolioValue,
  type AccountModeSummaryMode,
} from "@sigla/portfolio/server";
import {
  SpotAccountState,
  type SpotAccountStateFields,
  type SpotUsdcValuation,
} from "@sigla/spot/server";

// 所有者账户的跨 context 拼装（研究 tool 的账户总览与条件检查的保证金率共用一条路径）：perps（clearinghouseState）
// + spot（spotClearinghouseState + spot 估值）→ portfolio 的账户模式汇总，与壳的 `accountModeSummaryProjection` 同口径
//（outcome 持仓与 PM 借贷供给不在 M1 范围，见 CONTEXT.md）。🔒 零算术：派生全在 portfolio 公式里。

export interface OwnerAccountReads {
  readonly mode: AccountModeSummaryMode;
  readonly account: {
    readonly summary: AccountSummary;
    readonly risk: PerpsDexAccountRisk;
  };
  readonly spotFields: SpotAccountStateFields;
  readonly valuation: SpotUsdcValuation;
}

export function ownerAccountModeSummary(reads: OwnerAccountReads) {
  const spot = new SpotAccountState(reads.spotFields, "mainnet");
  const summary = buildAccountModeSummary(
    reads.mode,
    buildTradePortfolioValue({
      balances: spot.balances,
      valuation: reads.valuation,
      outcomeMarks: [],
    }),
    { dexes: [reads.account.risk], valuation: reads.valuation, collateralBalances: spot.balances },
    {
      portfolioMarginRatio: spot.portfolioMarginRatio,
      usdcToken: spot.usdcToken,
      portfolioBorrowRatios: spot.portfolioBorrowRatios,
    },
  );
  return { spot, summary };
}
