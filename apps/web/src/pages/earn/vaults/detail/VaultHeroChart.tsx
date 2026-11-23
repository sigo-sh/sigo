import { lazy, Suspense, useId } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { cn } from "@sigla/uikit";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import type { VaultDetail, VaultDetailRange, VaultPerformanceMetric } from "@sigla/vaults";
import { vaultHeroChartOf } from "@sigla/vaults/shell";

import { SegmentButton } from "./VaultSegmentButton";

const VAULT_CHART_METRICS: readonly VaultPerformanceMetric[] = ["pnl", "value"];
const VaultDetailChart = lazy(() =>
  import("./VaultDetailChart").then((module) => ({ default: module.VaultDetailChart })),
);

export function VaultHeroChart({
  detail,
  range,
  availableRanges,
  metric,
  onRangeChange,
  onMetricChange,
}: {
  readonly detail: VaultDetail;
  readonly range: VaultDetailRange;
  readonly availableRanges: readonly VaultDetailRange[];
  readonly metric: VaultPerformanceMetric;
  readonly onRangeChange: (range: VaultDetailRange) => void;
  readonly onMetricChange: (metric: VaultPerformanceMetric) => void;
}): React.ReactElement {
  const { t } = useLingui();
  const headingId = useId();
  const availableRangeSet = new Set(availableRanges);
  const rangeLabels: Record<VaultDetailRange, string> = {
    day: t`24h`,
    week: t`7D`,
    month: t`30D`,
    allTime: t`All-time`,
  };
  const chart = vaultHeroChartOf({
    detail,
    personalPerformance: null,
    scope: "vault",
    metric,
    range,
  });
  const { pnlUsd: pnl, hasPerformance, headlineTone, pnlTone } = chart;
  const headline = (metric === "pnl" ? chart.text.pnl : chart.text.accountValue) ?? "N/A";

  return (
    <section
      className="bg-card rounded-container flex min-h-[416px] flex-col p-[18px]"
      aria-labelledby={headingId}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id={headingId}
            className="text-muted-foreground text-caption leading-4 font-semibold tracking-[0.08em] uppercase"
          >
            {metric === "pnl" ? <Trans>PNL</Trans> : <Trans>Account Value</Trans>} ·{" "}
            {rangeLabels[range]}
          </h2>
          <div
            className={cn(
              "text-display mt-1 font-mono leading-9 font-bold tracking-[-0.02em] tabular-nums",
              headlineTone === "positive" && "text-long",
              headlineTone === "negative" && "text-short",
              headlineTone === "neutral" && "text-foreground",
            )}
          >
            {headline}
          </div>
          {metric === "value" && pnl !== null && (
            <div
              className={cn(
                "text-body mt-1 font-mono leading-5 font-semibold tabular-nums",
                pnlTone === "positive" && "text-long",
                pnlTone === "negative" && "text-short",
                pnlTone === "neutral" && "text-muted-foreground",
              )}
            >
              {chart.text.pnl}
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="bg-fill-2 rounded-container flex h-[26px] items-center gap-1 p-0.5">
            {VAULT_CHART_METRICS.map((item) => (
              <SegmentButton
                key={item}
                isActive={metric === item}
                onClick={() => onMetricChange(item)}
              >
                {item === "pnl" ? <Trans>PNL</Trans> : <Trans>Account Value</Trans>}
              </SegmentButton>
            ))}
          </div>
          <div className="bg-fill-2 rounded-container flex h-[26px] items-center gap-1 p-0.5">
            {chart.ranges.map((item) => (
              <SegmentButton
                key={item}
                isActive={range === item}
                isDisabled={!availableRangeSet.has(item)}
                testId={`vault-detail-range-${item}`}
                onClick={() => onRangeChange(item)}
              >
                {rangeLabels[item]}
              </SegmentButton>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 min-h-0 flex-1">
        {hasPerformance ? (
          <Suspense fallback={<Skeleton className="h-full min-h-[260px] w-full" />}>
            <VaultDetailChart points={chart.points} />
          </Suspense>
        ) : (
          <div
            className="text-muted-foreground text-body flex h-full min-h-[260px] items-center justify-center"
            data-testid="vault-performance-empty"
          >
            <Trans>No data yet</Trans>
          </div>
        )}
      </div>
    </section>
  );
}
