import { Trans } from "@lingui/react/macro";

import { portfolioHistorySummaryOf } from "@sigla/portfolio/shell";
import { stakingAccountHypeText } from "@sigla/staking/shell";
import { maskBalance } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit";

import { useMaskBalances } from "@/account";

import { cardClassName } from "../styles";
import type { PerformanceRange, PortfolioPageData, ProductScope } from "../types";
import { getEquitySummary, getPerformanceDisplay, performanceHistorySnapshot } from "./displays";
import { SelectMenu } from "./SelectMenu";
import { GroupLabel, Metric } from "./text";

function productScopeLabel(scope: string) {
  return scope === "perps" ? <Trans>Perps</Trans> : <Trans>Perps + Spot + Vaults</Trans>;
}

// `allTime` 单独过 i18n（真实短语），其余三档是不翻译的刻度缩写（与官方一致）。
const PERFORMANCE_RANGE_LABEL: Record<Exclude<PerformanceRange, "allTime">, string> = {
  day: "24h",
  week: "7D",
  month: "30D",
};

function performanceRangeLabel(range: string) {
  if (range === "allTime") return <Trans>All-time</Trans>;
  return PERFORMANCE_RANGE_LABEL[range as Exclude<PerformanceRange, "allTime">];
}

export function PerformanceCard({
  range,
  scope,
  portfolioData,
  onRangeChange,
  onScopeChange,
  className,
}: {
  readonly range: PerformanceRange;
  readonly scope: ProductScope;
  readonly portfolioData: PortfolioPageData | undefined;
  readonly onRangeChange: (range: PerformanceRange) => void;
  readonly onScopeChange: (scope: ProductScope) => void;
  readonly className?: string;
}) {
  const summary = portfolioHistorySummaryOf(
    performanceHistorySnapshot(range, scope, portfolioData),
  );
  const performance = getPerformanceDisplay(portfolioData, summary);
  const equitySummary = getEquitySummary(portfolioData);
  // Staking Account 行以 HYPE 计（非 USD），口径归 staking 读模型。
  const stakingAccountText = stakingAccountHypeText(portfolioData?.overview.stakingAccountHype);
  // 绩效来自 portfolio history、权益来自 overview——两路各自首屏取数，骨架分开跟（稿 10-04）。
  const isPerformanceLoading = portfolioData?.isHistoryLoading ?? false;
  const isEquityLoading = portfolioData?.isOverviewLoading ?? false;
  const maskBalances = useMaskBalances();

  return (
    <section
      className={cn(cardClassName, "flex min-h-[294px] flex-col gap-3 p-4", className)}
      aria-busy={isPerformanceLoading || isEquityLoading}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SelectMenu
          value={scope}
          options={["all", "perps"]}
          renderLabel={productScopeLabel}
          align="left"
          onChange={(value) => onScopeChange(value as ProductScope)}
        />
        <SelectMenu
          value={range}
          options={["day", "week", "month", "allTime"]}
          renderLabel={performanceRangeLabel}
          onChange={(value) => onRangeChange(value as PerformanceRange)}
        />
      </div>
      <GroupLabel>
        <Trans>Performance</Trans>
      </GroupLabel>
      <Metric
        label={<Trans>PNL</Trans>}
        value={maskBalance(performance.pnl, maskBalances)}
        tone={maskBalances ? undefined : performance.pnlTone}
        loading={isPerformanceLoading}
      />
      <Metric
        label={<Trans>Volume</Trans>}
        value={maskBalance(performance.volume, maskBalances)}
        loading={isPerformanceLoading}
        // 官方仅在全账户口径下提示：outcome 成交不计费故不计入 Volume；Perps 口径无此提示
        tooltip={
          scope === "perps" ? undefined : (
            <Trans>Excludes outcome trades that do not pay fees</Trans>
          )
        }
      />
      <Metric
        label={<Trans>Max Drawdown</Trans>}
        value={performance.dd}
        loading={isPerformanceLoading}
      />
      <div className="bg-border my-1 h-px" />
      <GroupLabel>
        <Trans>Equity Breakdown</Trans>
      </GroupLabel>
      <Metric
        label={<Trans>Total Equity</Trans>}
        value={maskBalance(equitySummary.total, maskBalances)}
        testId="portfolio-equity-total"
        loading={isEquityLoading}
      />
      <Metric
        label={<Trans>Trading Equity</Trans>}
        value={maskBalance(equitySummary.trading, maskBalances)}
        tooltip={<Trans>Includes spot and perps accounts</Trans>}
        testId="portfolio-equity-trading"
        loading={isEquityLoading}
      />
      <Metric
        label={<Trans>Vault Equity</Trans>}
        value={maskBalance(equitySummary.vault, maskBalances)}
        testId="portfolio-equity-vault"
        loading={isEquityLoading}
      />
      <Metric
        label={<Trans>Earn Balance</Trans>}
        value={maskBalance(equitySummary.earn, maskBalances)}
        testId="portfolio-equity-earn"
        loading={isEquityLoading}
      />
      <Metric
        label={<Trans>Staking Account</Trans>}
        value={maskBalance(stakingAccountText, maskBalances)}
        tooltip={<Trans>Staking Balance + Total Staked</Trans>}
        testId="portfolio-equity-staking"
        loading={isEquityLoading}
      />
    </section>
  );
}
