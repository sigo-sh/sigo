// 回测报告的前 70% / 后 30%（SIG-211，spec §14.11，SIG-198 的 `sampleComparison`）：按时间切，两列并排五个数（Return / Max drawdown /
// Win rate / Payoff ratio / Trades），列头写各自的日期段；两条过拟合提示用 warning 色、各带一行说明。用词同对话里的回测卡。
// 数字都是 strategy 侧算好的，壳只格式化。旧报告没有这块写一句「再跑一次才有」；任一段缺收盘点（null）整块不出。
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";

import { formatDate, formatPercent, withThousands } from "@sigla/shared-kernel";
import type { BacktestRecord, BacktestSampleMetrics } from "@sigla/strategy";
import { cn, Panel } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";

import { pnlTone, signedPct } from "@/platform/strategy/strategyDisplay";

const pct = (value: string | null) =>
  value === null ? "—" : `${withThousands(formatPercent(value, 2))}%`;
const ratio = (value: string | null) =>
  value === null ? "—" : withThousands(formatPercent(value, 2));

interface Row {
  readonly label: string;
  readonly cell: (metrics: BacktestSampleMetrics) => { text: string; className?: string };
}

export function BacktestSampleSplit({ record }: { readonly record: BacktestRecord }) {
  const { t, i18n } = useLingui();
  if (record.outcome.status !== "completed") return null;
  const { sampleComparison: split, summary } = record.outcome.result;
  if (split === null) return null;
  if (split === undefined) {
    return (
      <Panel
        title={t`Earlier 70% vs latest 30%`}
        actions={<span className="text-muted-foreground text-label">{t`Not available`}</span>}
        data-testid="strategy-backtest-split"
      >
        <span className="text-muted-foreground text-body">
          {t`This report was made before the comparison existed. Run it again to see it.`}
        </span>
      </Panel>
    );
  }

  const date = (at: number) => formatDate(at, i18n.locale);
  const rows: readonly Row[] = [
    {
      label: t`Return`,
      cell: (m) =>
        m.totalReturnPct === null
          ? { text: "—" }
          : { text: signedPct(m.totalReturnPct), className: pnlTone(m.totalReturnPct) },
    },
    { label: t`Max drawdown`, cell: (m) => ({ text: pct(m.maxDrawdownPct) }) },
    { label: t`Win rate`, cell: (m) => ({ text: pct(m.winRatePct) }) },
    { label: t`Payoff ratio`, cell: (m) => ({ text: ratio(m.payoffRatio) }) },
    { label: t`Trades`, cell: (m) => ({ text: String(m.tradeCount) }) },
  ];
  const warnings = [
    split.warnings.outOfSampleDegradation
      ? {
          title: t`Weaker in the latest 30%`,
          text: t`Its return per day fell to under half of the earlier part.`,
        }
      : null,
    split.warnings.tooManyParameters
      ? {
          title: t`Few trades for its parameters`,
          text: i18n._(
            msg({
              message: `${ph({ trades: summary.tradeCount })} trades for ${ph({ params: split.parameterCount })} parameters, so the rules may fit the past too closely.`,
            }),
          ),
        }
      : null,
  ].filter((warning) => warning !== null);
  const columns = [
    {
      key: "earlier",
      title: t`Earlier 70%`,
      range: `${date(record.range.from)} – ${date(split.splitAt)}`,
      metrics: split.inSample,
    },
    {
      key: "latest",
      title: t`Latest 30%`,
      range: `${date(split.splitAt)} – ${date(record.range.to)}`,
      metrics: split.outOfSample,
    },
  ];

  return (
    <Panel
      title={t`Earlier 70% vs latest 30%`}
      actions={
        warnings.length > 0 ? (
          <Badge color="orange">
            <Plural value={warnings.length} one="# warning" other="# warnings" />
          </Badge>
        ) : (
          <span className="text-muted-foreground text-label">{t`Split by time`}</span>
        )
      }
      data-testid="strategy-backtest-split"
    >
      <div className="flex flex-col gap-3">
        {/* eslint-disable-next-line no-restricted-syntax -- 三列紧凑对照表（同 BacktestMetrics 的 Long and short 小表），DataTable 的行高与密度令牌对不上 */}
        <table className="text-body flex flex-col">
          <caption className="sr-only">{t`Earlier 70% and latest 30% compared`}</caption>
          <thead className="contents">
            <tr className="grid grid-cols-3 gap-x-4">
              <th scope="col">
                <span className="sr-only">{t`Metric`}</span>
              </th>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className="flex flex-col gap-0.5 pb-2 text-right font-normal"
                >
                  <span className="font-semibold">{column.title}</span>
                  <span className="text-muted-foreground text-label">{column.range}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="contents">
            {rows.map((row) => (
              <tr key={row.label} className="border-hair grid grid-cols-3 gap-x-4 border-t">
                <th scope="row" className="text-muted-foreground py-1.5 text-left font-normal">
                  {row.label}
                </th>
                {columns.map((column) => {
                  const cell = row.cell(column.metrics);
                  return (
                    <td
                      key={column.key}
                      className={cn("py-1.5 text-right font-medium", cell.className)}
                    >
                      {cell.text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {warnings.map((warning) => (
          <div key={warning.title} className="border-border flex items-start gap-2 border-t pt-3">
            <AlertTriangle className="text-warning mt-px size-4 shrink-0" aria-hidden="true" />
            <span className="flex flex-col gap-0.5">
              <span className="text-body text-warning font-medium">{warning.title}</span>
              <span className="text-muted-foreground text-label">{warning.text}</span>
            </span>
          </div>
        ))}
      </div>
    </Panel>
  );
}
