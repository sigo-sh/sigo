// 策略列表顶部的运行表现（稿 `web-strategies` Running performance；2026-11-18 策略 UI 评审第 1 批，同策略页试点）：uikit Panel +
// StatTile，按模式各一格（Net PnL / Return / Today），实盘（真钱）与模拟（模拟资金）分开不相加、只列有数据的模式。配额降成标题栏右侧
// 一行小字（活跃部署 = 运行中 + 暂停中，用满变 warning 色）；回测次数配额不上列表页。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { QuotaUsage, RunTotals, StrategyListSummary } from "@sigla/strategy";
import { cn, Panel, StatTile } from "@sigla/uikit";

import { InfoTip, ModeBadge } from "@/platform/strategy/StrategyBadges";
import { pnlTone, signedPct, signedQuote } from "@/platform/strategy/strategyDisplay";

/** StatTile 的副值色调：按正负取 long / short，零为 muted。 */
function statTone(value: string): "long" | "short" | "muted" {
  const tone = pnlTone(value);
  return tone === "text-long" ? "long" : tone === "text-short" ? "short" : "muted";
}

function ModeTotals({
  mode,
  totals,
}: {
  readonly mode: "live" | "paper";
  readonly totals: RunTotals;
}) {
  const { t, i18n } = useLingui();
  return (
    <StatTile
      data-testid={`strategy-summary-${mode}`}
      label={
        <span className="inline-flex items-center gap-1.5">
          <ModeBadge mode={mode} />
          {t`Net PnL`}
        </span>
      }
      value={
        <>
          {signedQuote(totals.netPnl)}
          <span className="text-label text-muted-foreground ml-1.5 font-normal">{"USDC"}</span>
        </>
      }
      change={i18n._(
        msg({
          message: `${ph({ ret: signedPct(totals.returnPct) })} · Today ${ph({ today: signedQuote(totals.todayPnl) })}`,
        }),
      )}
      tone={statTone(totals.returnPct)}
    />
  );
}

export function StrategySummary({
  summary,
  quota,
}: {
  readonly summary: StrategyListSummary;
  readonly quota: QuotaUsage | undefined;
}) {
  const { t, i18n } = useLingui();
  const slots = quota?.deployments;
  const full = slots !== undefined && slots.active >= slots.limit;
  const active = summary.live !== null || summary.paper !== null;
  return (
    <Panel
      flush
      data-testid="strategy-summary"
      title={
        <span className="inline-flex items-center gap-1.5">
          {t`Running performance`}
          <InfoTip
            label={t`About these figures`}
            title={t`Running performance`}
            points={[
              t`Live is real money on your Hyperliquid account. Paper is simulated, so it’s never added to live.`,
              t`Net PnL is after fees and funding.`,
              t`Totals count running and paused deployments. Stopped ones stay on each strategy’s page.`,
            ]}
          />
        </span>
      }
      actions={
        slots === undefined ? undefined : (
          <span
            data-testid="strategy-summary-slots"
            className={cn("text-label", full ? "text-warning" : "text-muted-foreground")}
          >
            {i18n._(
              msg({
                message: `${ph({ active: slots.active })} of ${ph({ limit: slots.limit })} deployment slots in use`,
              }),
            )}
          </span>
        )
      }
    >
      {active ? (
        <dl className="bg-border m-0 grid auto-cols-fr grid-flow-col gap-px">
          {summary.live === null ? null : <ModeTotals mode="live" totals={summary.live} />}
          {summary.paper === null ? null : <ModeTotals mode="paper" totals={summary.paper} />}
        </dl>
      ) : (
        <div className="p-panel-p flex flex-col gap-1">
          <span className="text-body font-medium">{t`Not running`}</span>
          <span className="text-muted-foreground text-label">{t`Open a strategy to start paper trading.`}</span>
        </div>
      )}
    </Panel>
  );
}
