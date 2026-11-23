import { useLingui } from "@lingui/react/macro";

import { formatPercent, withThousands } from "@sigla/shared-kernel";
import type { BacktestSummary } from "@sigla/strategy";
import { cn } from "@sigla/uikit";

import { pnlTone, signedPct } from "../strategyDisplay";

/** 百分比（2 位小数、千分位）；指标缺席为「—」。 */
const pct = (value: string | null) =>
  value === null ? "—" : `${withThousands(formatPercent(value, 2))}%`;

/** 回测的四个数（同对话里的回测卡）：收益、最大回撤、胜率、笔数。 */
export function SummaryBacktestStats({ summary }: { readonly summary: BacktestSummary }) {
  const { t } = useLingui();
  const stats: readonly { label: string; value: string; tone?: string }[] = [
    {
      label: t`Return`,
      value: signedPct(summary.totalReturnPct),
      tone: pnlTone(summary.totalReturnPct),
    },
    { label: t`Max drawdown`, value: pct(summary.maxDrawdownPct) },
    { label: t`Win rate`, value: pct(summary.winRatePct) },
    { label: t({ message: "Trades", context: "trade-count" }), value: String(summary.tradeCount) },
  ];
  return (
    <div className="rounded-container ring-border bg-hair grid grid-cols-2 gap-px overflow-hidden ring-1 ring-inset">
      {stats.map(({ label, value, tone }) => (
        <span key={label} className="bg-card flex flex-col gap-0.5 px-3 py-2.5">
          <span className="text-muted-foreground text-label">{label}</span>
          <span className={cn("font-medium", tone)}>{value}</span>
        </span>
      ))}
    </div>
  );
}
