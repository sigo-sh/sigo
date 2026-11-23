import { Plural, useLingui } from "@lingui/react/macro";

import type { StrategyDetail } from "@sigla/strategy";

import { SummaryModeTotals } from "./SummaryModeTotals";
import { SummarySection } from "./SummarySection";

/** 运行表现：按模式合计，只列有数据的模式（真钱与模拟资金不相加）；还没开跑给一句下一步。 */
export function SummaryRuns({
  performance,
  pausedCount,
}: {
  readonly performance: StrategyDetail["performance"];
  readonly pausedCount: number;
}) {
  const { t } = useLingui();
  const { live, paper } = performance;
  return (
    <SummarySection
      title={t`Running performance`}
      testId="strategy-summary-runs"
      trailing={
        pausedCount === 0 ? undefined : (
          <Plural value={pausedCount} one="# paused" other="# paused" />
        )
      }
    >
      {live === null && paper === null ? (
        <div className="flex flex-col gap-1">
          <span className="text-text-3 text-body font-medium">{t`Not running`}</span>
          <span className="text-muted-foreground text-label">{t`Start paper trading to track it here.`}</span>
        </div>
      ) : (
        <dl className="rounded-container bg-border ring-border m-0 grid auto-cols-fr grid-flow-col gap-px overflow-hidden ring-1 ring-inset">
          {live === null ? null : <SummaryModeTotals mode="live" totals={live} />}
          {paper === null ? null : <SummaryModeTotals mode="paper" totals={paper} />}
        </dl>
      )}
    </SummarySection>
  );
}
