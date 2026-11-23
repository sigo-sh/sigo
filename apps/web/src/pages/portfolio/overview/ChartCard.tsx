import { Trans } from "@lingui/react/macro";

import { portfolioHistorySummaryOf } from "@sigla/portfolio/shell";
import { maskBalance } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { useMaskBalances } from "@/account";

import { cardClassName, downTextClassName, mutedTextClassName, upTextClassName } from "../styles";
import type { ChartMetric, ChartRange, PortfolioPageData } from "../types";
import { chartHistorySnapshot, getChartDisplay } from "./displays";
import { PortfolioHistoryChart } from "./PortfolioHistoryChart";
import { ValueSkeleton } from "./text";
import { ChartMetricTabs, SegmentedControl } from "./toggles";

const LOADING_GRID_ROWS = ["top", "upper", "lower", "bottom"] as const;

// 稿 10-04：history 首屏取数时曲线隐藏，留 4 条虚线网格 + Y 轴刻度位骨架，绘图区正中转圈。
// 几何对齐真图：Y 轴宽 52、绘图区上 8 / 右 8（PortfolioHistoryChart 的 CHART_MARGIN）。
function ChartLoading() {
  return (
    <div className="absolute inset-0" data-testid="portfolio-chart-loading">
      <div className="absolute top-2 right-2 bottom-0 left-0 flex flex-col justify-between">
        {LOADING_GRID_ROWS.map((row) => (
          <div key={row} className="flex h-0 items-center">
            <span className="flex w-13 shrink-0 justify-end pr-2">
              <Skeleton className="h-2.5 w-7" />
            </span>
            <span className="border-border flex-1 border-t border-dashed" />
          </div>
        ))}
      </div>
      <div className="text-muted-foreground absolute top-2 right-2 bottom-0 left-13 flex items-center justify-center">
        <Spinner />
      </div>
    </div>
  );
}

export function ChartCard({
  metric,
  range,
  portfolioData,
  onMetricChange,
  onRangeChange,
  className,
}: {
  readonly metric: ChartMetric;
  readonly range: ChartRange;
  readonly portfolioData: PortfolioPageData | undefined;
  readonly onMetricChange: (metric: ChartMetric) => void;
  readonly onRangeChange: (range: ChartRange) => void;
  readonly className?: string;
}) {
  const summary = portfolioHistorySummaryOf(chartHistorySnapshot(metric, range, portfolioData));
  const meta = getChartDisplay(metric, range, portfolioData, summary);
  const isLoading = portfolioData?.isHistoryLoading ?? false;
  const maskBalances = useMaskBalances();
  // 遮罩态中性化方向色：meta.tone 只在 pnl/perps-pnl 维度才会是 up/down，Account Value 维度恒
  // "accent"（本就不随盈亏变色）——故下面两处判断天然只影响 pnl 系曲线，value 曲线不受影响。
  const toneClassName = maskBalances
    ? "text-foreground"
    : meta.tone === "up"
      ? upTextClassName
      : meta.tone === "down"
        ? downTextClassName
        : "text-foreground";
  const chartColor = maskBalances
    ? meta.tone === "accent"
      ? "var(--primary)"
      : "var(--muted-foreground)"
    : meta.tone === "down"
      ? "var(--short)"
      : meta.tone === "up"
        ? "var(--long)"
        : "var(--primary)";

  return (
    <section
      data-testid="portfolio-chart-card"
      className={cn(
        cardClassName,
        "border-primary/20 flex min-h-[294px] flex-col overflow-hidden border",
        className,
      )}
      aria-busy={isLoading}
    >
      <ChartMetricTabs
        value={metric}
        options={[
          { value: "value", label: <Trans>Account Value</Trans> },
          { value: "pnl", label: <Trans>PNL</Trans> },
          { value: "perps-pnl", label: <Trans>Perps PnL</Trans> },
        ]}
        onChange={onMetricChange}
        extra={
          <SegmentedControl
            value={range}
            options={[
              { value: "day", label: "24h" },
              { value: "week", label: "7D" },
              { value: "month", label: "30D" },
              { value: "allTime", label: <Trans>All-time</Trans> },
            ]}
            onChange={onRangeChange}
          />
        }
      />
      <div className="px-4 pt-4 pb-1">
        <div className={cn("text-label leading-4 font-medium", mutedTextClassName)}>
          {meta.label}
        </div>
        <div className="mt-1 flex flex-wrap items-baseline gap-3">
          <span
            className={cn("text-title-lg leading-[26px] font-semibold tabular-nums", toneClassName)}
          >
            {isLoading ? (
              <ValueSkeleton className="h-5 w-30" />
            ) : (
              maskBalance(meta.headline, maskBalances)
            )}
          </span>
          {/* 副数字只有 Account Value 维度有；取数中按维度占位，免得数据到达时整行跳 */}
          {isLoading && metric === "value" && (
            <span className="text-body leading-5">
              <ValueSkeleton className="h-3.5 w-24" />
            </span>
          )}
          {!isLoading && meta.sub !== undefined && (
            <span
              className={cn(
                "text-body leading-5 font-medium tabular-nums",
                maskBalances
                  ? "text-foreground"
                  : meta.subTone === "down"
                    ? downTextClassName
                    : meta.subTone === "up"
                      ? upTextClassName
                      : mutedTextClassName,
              )}
            >
              {maskBalance(meta.sub, maskBalances)}
            </span>
          )}
        </div>
      </div>
      <div className="relative mx-2 mb-2 min-h-[220px] flex-1">
        {isLoading ? (
          <ChartLoading />
        ) : (
          <PortfolioHistoryChart
            points={meta.points}
            color={chartColor}
            metric={metric}
            range={range}
          />
        )}
      </div>
    </section>
  );
}
