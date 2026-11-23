// PnL 曲线（稿：800×180 面积图 + 右上区间档）。坐标只服务绘图，数值展示恒走 BigNumber 格式化。
import { Trans, useLingui } from "@lingui/react/macro";

import type { PortfolioHistorySnapshot, PortfolioRangeKey } from "@sigla/portfolio";
import { PORTFOLIO_RANGE_OPTIONS, rangeSnapshotOf, rangeSummaryOf } from "@sigla/portfolio/shell";
import { safeBN } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { numberForChart } from "@/platform/format/amountFormat";

import { signedUsd, toneClassName, toneOf } from "./profileFormat";

/** 区间档标签照稿（1D / 1W / 1M / All），键沿用 Account 页的 24H / 7D / 30D / All。 */
const RANGE_LABEL: Record<PortfolioRangeKey, string> = {
  "24H": "1D",
  "7D": "1W",
  "30D": "1M",
  All: "All",
};

const WIDTH = 800;
const HEIGHT = 180;

type History =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | {
      readonly status: "ready";
      readonly value: ReadonlyArray<PortfolioHistorySnapshot>;
    };

function pathsOf(values: ReadonlyArray<number>): { line: string; area: string } | null {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const step = WIDTH / (values.length - 1);
  const points = values.map((v, i) => {
    const x = i * step;
    // 上下各留 8 的边距，平线落在中部
    const y = HEIGHT - 8 - ((v - min) / span) * (HEIGHT - 16);
    // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-tofixed-display -- SVG 绘图坐标，不是展示数值
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  const line = `M${points.join(" L")}`;
  return { line, area: `${line} L${WIDTH} ${HEIGHT} L0 ${HEIGHT} Z` };
}

export function ProfilePnlChart({
  history,
  rangeKey,
  onRangeChange,
}: {
  readonly history: History | undefined;
  readonly rangeKey: PortfolioRangeKey;
  readonly onRangeChange: (key: PortfolioRangeKey) => void;
}) {
  const { keys: rangeKeys } = PORTFOLIO_RANGE_OPTIONS;
  const { t } = useLingui();
  const ready = history?.status === "ready" ? history.value : undefined;
  const summary = rangeSummaryOf(ready, rangeKey);
  const rangeSnapshot = rangeSnapshotOf(ready, rangeKey);
  const pnl = summary ? safeBN(summary.pnlChangeUsdc) : undefined;
  const tone = pnl ? toneOf(pnl) : undefined;
  const series = rangeSnapshot?.pnlHistory;
  const paths = pathsOf((series ?? []).map((p) => numberForChart(p.value)));
  const color = tone === "down" ? "var(--short)" : "var(--long)";
  return (
    <div className="rounded-container ring-border p-4 ring-1" data-testid="profile-pnl-chart">
      <div className="flex items-center justify-between">
        <span className="text-body text-muted-foreground">
          <Trans>PnL</Trans>{" "}
          <b data-testid="profile-range-pnl" className={cn("tabular-nums", toneClassName(tone))}>
            {pnl ? signedUsd(pnl) : "--"}
          </b>
        </span>
        <SegmentedToggleGroup
          type="single"
          value={rangeKey}
          aria-label={t`PnL range`}
          onValueChange={(value) => {
            if (value !== "") onRangeChange(value as PortfolioRangeKey);
          }}
        >
          {rangeKeys.map((key) => (
            <SegmentedToggleGroupItem
              key={key}
              value={key}
              data-testid={`profile-range-${key}`}
              aria-label={RANGE_LABEL[key]}
            >
              {RANGE_LABEL[key]}
            </SegmentedToggleGroupItem>
          ))}
        </SegmentedToggleGroup>
      </div>
      <div className="mt-3 h-[180px]">
        {history === undefined || history.status === "loading" ? (
          <Skeleton data-testid="profile-curve-loading" className="h-full w-full" />
        ) : paths === null ? (
          <div className="bg-fill rounded-container text-muted-foreground text-label flex h-full items-center justify-center">
            {history.status === "unavailable" ? (
              <Trans>Chart unavailable</Trans>
            ) : (
              <Trans>No history yet</Trans>
            )}
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="profile-pnl-fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={color} stopOpacity="0.2" />
                <stop offset="1" stopColor={color} stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={paths.area} fill="url(#profile-pnl-fill)" />
            <path
              d={paths.line}
              fill="none"
              stroke={color}
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
      </div>
    </div>
  );
}
