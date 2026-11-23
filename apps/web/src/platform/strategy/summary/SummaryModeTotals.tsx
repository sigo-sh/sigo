import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ModeRun } from "@sigla/strategy";
import { StatTile } from "@sigla/uikit";

import { ModeBadge } from "../StrategyBadges";
import { pnlTone, signedPct, signedQuote } from "../strategyDisplay";

/** StatTile 的副值色调：按正负取 long / short，零为 muted（同策略页 Running performance）。 */
function statTone(value: string): "long" | "short" | "muted" {
  const tone = pnlTone(value);
  return tone === "text-long" ? "long" : tone === "text-short" ? "short" : "muted";
}

/** 一个模式的合计（运行中 + 暂停中，扣手续费与资金费）：模式徽标 + Net PnL，副值收益与今日。 */
export function SummaryModeTotals({
  mode,
  totals,
}: {
  readonly mode: "live" | "paper";
  readonly totals: ModeRun;
}) {
  const { t, i18n } = useLingui();
  return (
    <StatTile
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
