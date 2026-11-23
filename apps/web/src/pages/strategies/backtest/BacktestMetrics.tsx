// 回测报告「Result」面板底部默认收起的 More metrics（2026-11-18 策略 UI 评审第 2 批，稿 `web-strategy-backtest`，同部署页的写法）：
// 主视图只留四个核心数，其余比率（盈亏比 / 年化 / Sharpe / Sortino / Calmar / 赢亏笔数，2026-11-23 与部署页统一 6 项；买入持有只在权益图上）、
// 多空分开、费用与资金费都收在这里。
// 数字都是 strategy 侧算好的（`BacktestSummary`），壳只格式化。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";

import { formatOfficialQuote, formatPercent, withThousands } from "@sigla/shared-kernel";
import type { BacktestSummary, TradeStats } from "@sigla/strategy";
import { cn } from "@sigla/uikit";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@sigla/uikit/ui/collapsible";

import { pnlTone, signedPct, signedQuote } from "@/platform/strategy/strategyDisplay";

const pct = (value: string | null) =>
  value === null ? "—" : `${withThousands(formatPercent(value, 2))}%`;
const ratio = (value: string | null) =>
  value === null ? "—" : withThousands(formatPercent(value, 2));

const SIDE_COLS = "grid-cols-[56px_repeat(4,minmax(0,1fr))_minmax(0,1.3fr)]";

/** 一格比率：标签 + 数 + 一句口径。 */
function Metric({
  label,
  value,
  sub,
  tone,
}: {
  readonly label: string;
  readonly value: string;
  readonly sub: string;
  readonly tone?: string | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-muted-foreground text-caption">{label}</dt>
      <dd className={cn("text-body m-0 font-medium", tone)}>{value}</dd>
      <dd className="text-muted-foreground text-caption m-0 truncate">{sub}</dd>
    </div>
  );
}

function SideRow({
  label,
  stats,
  tone,
  strong = false,
}: {
  readonly label: string;
  readonly stats: TradeStats;
  readonly tone?: string;
  readonly strong?: boolean;
}) {
  return (
    <tr
      className={cn(
        "border-hair text-label grid min-h-7.5 items-center gap-2 border-t",
        SIDE_COLS,
        strong && "font-medium",
      )}
    >
      <td className={tone}>{label}</td>
      <td className="text-right">{stats.tradeCount}</td>
      <td className="text-right">{pct(stats.winRatePct)}</td>
      <td className="text-right">{ratio(stats.payoffRatio)}</td>
      <td className="text-right">{ratio(stats.profitFactor)}</td>
      <td className={cn("text-right", pnlTone(stats.netPnl))}>{signedQuote(stats.netPnl)}</td>
    </tr>
  );
}

export function BacktestMoreMetrics({ summary }: { readonly summary: BacktestSummary }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const costs: readonly (readonly [string, string, string | undefined])[] = [
    [t`Hyperliquid fees`, `${formatOfficialQuote(summary.fees.hl)} USDC`, undefined],
    [t`Builder fee`, `${formatOfficialQuote(summary.fees.builder)} USDC`, undefined],
    [t`Total fees`, `${formatOfficialQuote(summary.fees.total)} USDC`, "font-medium"],
    [t`Net funding`, `${signedQuote(summary.funding)} USDC`, pnlTone(summary.funding)],
    [t`Liquidations`, String(summary.liquidations), undefined],
  ];
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="border-border border-t p-1">
      <CollapsibleTrigger
        className="text-muted-foreground text-label hover:bg-fill-3 hover:text-foreground rounded-control flex h-8 w-full items-center gap-1.5 px-3 font-medium transition-colors"
        data-testid="strategy-backtest-more-metrics"
      >
        {open ? t`Fewer metrics` : t`More metrics`}
        <ChevronDown
          className={cn("size-3.5 transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-4 px-3 pt-2 pb-3">
          <dl className="m-0 grid grid-cols-6 gap-3">
            <Metric
              label={t`Payoff ratio`}
              value={ratio(summary.payoffRatio)}
              sub={t`Avg win ÷ avg loss`}
            />
            <Metric
              label={t`Annualized`}
              value={
                summary.annualizedReturnPct === null ? "—" : signedPct(summary.annualizedReturnPct)
              }
              tone={
                summary.annualizedReturnPct === null
                  ? undefined
                  : pnlTone(summary.annualizedReturnPct)
              }
              sub={t`Return per year`}
            />
            <Metric
              label={t`Sharpe`}
              value={ratio(summary.sharpeRatio)}
              sub={t`Return ÷ volatility`}
            />
            <Metric
              label={t`Sortino`}
              value={ratio(summary.sortinoRatio)}
              sub={t`Return ÷ downside volatility`}
            />
            <Metric
              label={t`Calmar`}
              value={ratio(summary.calmarRatio)}
              sub={t`Annualized ÷ max drawdown`}
            />
            <Metric
              label={t`Won · lost`}
              value={`${summary.winningTrades} · ${summary.losingTrades}`}
              sub={t`Closed trades in profit · at a loss`}
            />
          </dl>
          <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-6">
            {/* eslint-disable-next-line no-restricted-syntax -- 六列紧凑网格（行高 7.5、无排序 / 空态），DataTable 的行高与密度令牌对不上这张小表 */}
            <table className="flex min-w-0 flex-col">
              <caption className="text-label pb-1 text-left font-medium">{t`Long and short`}</caption>
              <thead className="contents">
                <tr className={cn("text-muted-foreground text-caption grid gap-2 pb-1", SIDE_COLS)}>
                  <th scope="col" className="font-normal">
                    <span className="sr-only">{t`Side`}</span>
                  </th>
                  <th scope="col" className="text-right font-normal">
                    {t({ message: "Trades", context: "trade-count" })}
                  </th>
                  <th scope="col" className="text-right font-normal">{t`Win rate`}</th>
                  <th scope="col" className="text-right font-normal">{t`Payoff`}</th>
                  <th scope="col" className="text-right font-normal">{t`Profit factor`}</th>
                  <th scope="col" className="text-right font-normal">{t`Net PnL (USDC)`}</th>
                </tr>
              </thead>
              <tbody className="contents">
                <SideRow label={t`Long`} stats={summary.long} tone="text-long" />
                <SideRow label={t`Short`} stats={summary.short} tone="text-short" />
                <SideRow label={t`All`} stats={summary} strong />
              </tbody>
            </table>
            <dl className="m-0 flex min-w-0 flex-col">
              <span className="text-label pb-1 font-medium">{t`Fees and funding`}</span>
              {costs.map(([label, value, tone]) => (
                <div
                  key={label}
                  className="border-hair text-label flex items-baseline justify-between gap-3 border-t py-1.5"
                >
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className={cn("m-0", tone)}>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
