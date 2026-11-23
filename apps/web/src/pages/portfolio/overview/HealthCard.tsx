import { Trans } from "@lingui/react/macro";

import { maskBalance } from "@sigla/trade-settings";
import { cn, StatTile } from "@sigla/uikit";

import { useMaskBalances } from "@/account";

import { downTextClassName, mutedTextClassName, upTextClassName } from "../styles";
import type { PortfolioPageData } from "../types";
import { getAccountHealthDisplay } from "./displays";
import { ValueSkeleton } from "./text";

// 稿 Health StatTile：状态文案 + Margin Ratio + 维持保证金 / 账户杠杆；数据缺席显 "--"（不伪造健康度）。
// 账户摘要首屏取数中：各数值位出骨架、进度条归零（稿 10-04）。
export function HealthCard({
  portfolioData,
}: {
  readonly portfolioData: PortfolioPageData | undefined;
}) {
  const health = getAccountHealthDisplay(portfolioData?.accountModeSummary);
  const isLoading = portfolioData?.accountModeSummary?.kind === "loading";
  const maskBalances = useMaskBalances();
  const toneClassName =
    health.status === "atRisk"
      ? downTextClassName
      : health.status === "healthy"
        ? upTextClassName
        : mutedTextClassName;

  return (
    <StatTile
      data-testid="portfolio-health-card"
      aria-busy={isLoading}
      label={
        <span className="flex items-center justify-between gap-2">
          <Trans>Margin Ratio</Trans>
          <span className={cn("font-medium", toneClassName)}>
            {isLoading ? (
              <ValueSkeleton className="h-3 w-13" />
            ) : health.status === "atRisk" ? (
              <Trans>At Risk</Trans>
            ) : health.status === "healthy" ? (
              <Trans>Healthy</Trans>
            ) : (
              "--"
            )}
          </span>
        </span>
      }
      value={
        <span data-testid="portfolio-margin-ratio">
          {isLoading ? <ValueSkeleton className="h-6 w-16" /> : health.marginRatio}
        </span>
      }
      change={
        <span className="flex gap-3 font-sans">
          <span>
            <Trans>Maint. margin</Trans>{" "}
            <span className="font-mono" data-testid="portfolio-maintenance-margin">
              {isLoading ? (
                <ValueSkeleton className="h-3 w-12" />
              ) : (
                maskBalance(health.maintenanceMargin, maskBalances)
              )}
            </span>
          </span>
          <span>
            <Trans>Leverage</Trans>{" "}
            <span className="font-mono" data-testid="portfolio-account-leverage">
              {isLoading ? <ValueSkeleton className="h-3 w-10" /> : health.accountLeverage}
            </span>
          </span>
        </span>
      }
    />
  );
}
