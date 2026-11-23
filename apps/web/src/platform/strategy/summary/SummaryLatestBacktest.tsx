import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { BacktestRecord } from "@sigla/strategy";
import { backtestFailureLabel } from "@sigla/strategy/shell";

import { LastSpan } from "../StrategyBadges";
import { relativeWhen } from "../strategyCopy";
import { marketLabel } from "../strategyDisplay";
import { SummaryBacktestStats } from "./SummaryBacktestStats";
import { SummarySection } from "./SummarySection";

/** 最新一次回测：四个数（失败的写人话）+ 市场与区间一行，整块进这次回测的完整报告。 */
export function SummaryLatestBacktest({
  scriptId,
  record,
  versionNumber,
}: {
  readonly scriptId: string;
  readonly record: BacktestRecord;
  readonly versionNumber: number | null;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const { config, outcome } = record;
  const when = relativeWhen(record.createdAt, i18n.locale);
  return (
    <SummarySection
      title={t`Latest backtest`}
      trailing={versionNumber === null ? when : `v${versionNumber} · ${when}`}
      testId="strategy-summary-backtest"
    >
      <Link
        to="/$locale/strategies/$scriptId/backtest"
        params={{ locale, scriptId }}
        search={{ id: record.id }}
        aria-label={t`Open the full backtest report`}
        className="flex flex-col gap-2 transition-opacity hover:opacity-85"
      >
        {outcome.status === "failed" ? (
          <span className="text-label">
            <span className="text-destructive font-medium">{t`Backtest failed`}</span>
            <span className="text-muted-foreground">{` · ${i18n._(backtestFailureLabel(outcome.error.code))}`}</span>
          </span>
        ) : (
          <SummaryBacktestStats summary={outcome.result.summary} />
        )}
        <span className="text-muted-foreground text-label">
          {`${marketLabel(config)} · `}
          <LastSpan range={record.requestedRange} />
        </span>
      </Link>
    </SummarySection>
  );
}
