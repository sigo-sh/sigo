// 回测报告的「Trades」（SIGLA-1881，稿 `web-strategy-backtest`；2026-11-18 策略 UI 评审第 2 批）：uikit Panel，逐笔交易新的在前，
// 7 列（进出场时间 / 方向 / 进出场价 / 净盈亏 / 离场原因；数量与 MAE / MFE 不上表）；净盈亏扣费与资金费。宽表横滑，先列 50 笔，
//「Show more trades」再加。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import { formatDateTime, formatOfficialQuote } from "@sigla/shared-kernel";
import type { ClosedTrade } from "@sigla/strategy";
import { cn, Panel } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { pnlTone, signedQuote } from "@/platform/strategy/strategyDisplay";

const PAGE = 50;
// 时间列放得下「Nov 16, 2025, 13:00」一行，不折行
const COLS = "grid-cols-[144px_144px_56px_96px_96px_112px_minmax(160px,2fr)]";

const EXIT_TRIGGER = {
  market: msg`Signal`,
  limit: msg`Signal`,
  stop: msg`Stop`,
  take_profit: msg`Take profit`,
  trailing_stop: msg`Trailing stop`,
  liquidation: msg`Liquidation`,
  manual: msg({ message: "Manual", context: "fill-source" }),
} as const;

export function BacktestTrades({
  trades,
}: {
  /** 先旧后新。 */
  readonly trades: readonly ClosedTrade[];
}) {
  const { t, i18n } = useLingui();
  const [shown, setShown] = useState(PAGE);
  const newestFirst = [...trades].reverse();
  return (
    <Panel
      flush
      data-testid="strategy-backtest-trades"
      title={t({ message: "Trades", context: "trade-list" })}
      actions={
        <span className="text-muted-foreground text-label">
          {i18n._(msg({ message: `${ph({ count: trades.length })} · Latest first, after fees` }))}
        </span>
      }
    >
      {trades.length === 0 ? (
        <p className="text-muted-foreground text-body p-panel-p m-0">{t`No closed trades.`}</p>
      ) : (
        <div className="overflow-x-auto">
          <div
            role="table"
            aria-label={t({ message: "Trades", context: "trade-list" })}
            className="min-w-[860px]"
          >
            <div
              role="row"
              className={cn(
                "text-muted-foreground text-caption grid h-8 items-center gap-3 px-4",
                COLS,
              )}
            >
              <span role="columnheader">{t`Entry time`}</span>
              <span role="columnheader">{t`Exit time`}</span>
              <span role="columnheader">{t`Side`}</span>
              <span role="columnheader" className="text-right">{t`Entry price`}</span>
              <span role="columnheader" className="text-right">{t`Exit price`}</span>
              <span role="columnheader" className="text-right">{t`Net PnL (USDC)`}</span>
              <span role="columnheader">{t`Exit reason`}</span>
            </div>
            {newestFirst.slice(0, shown).map((trade) => (
              <div
                key={`${trade.entryId}-${trade.exitTime}`}
                role="row"
                className={cn(
                  "border-hair text-label hover:bg-fill-3 grid min-h-9 items-center gap-3 border-t px-4 py-1.5 transition-colors",
                  COLS,
                )}
              >
                <span role="cell" className="whitespace-nowrap">
                  {formatDateTime(trade.entryTime, i18n.locale)}
                </span>
                <span role="cell" className="whitespace-nowrap">
                  {formatDateTime(trade.exitTime, i18n.locale)}
                </span>
                <span
                  role="cell"
                  className={trade.direction === "long" ? "text-long" : "text-short"}
                >
                  {trade.direction === "long" ? t`Long` : t`Short`}
                </span>
                <span role="cell" className="text-right">
                  {formatOfficialQuote(trade.entryPrice)}
                </span>
                <span role="cell" className="text-right">
                  {formatOfficialQuote(trade.exitPrice)}
                </span>
                <span role="cell" className={cn("text-right font-medium", pnlTone(trade.netPnl))}>
                  {signedQuote(trade.netPnl)}
                </span>
                <span
                  role="cell"
                  className="text-muted-foreground line-clamp-2"
                  title={trade.exitReason ?? undefined}
                >
                  {trade.exitReason ??
                    i18n._(
                      EXIT_TRIGGER[trade.exitTrigger === "breakout" ? "stop" : trade.exitTrigger],
                    )}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {trades.length > shown ? (
        <div className="border-hair border-t p-1">
          <Button variant="ghost" className="w-full" onClick={() => setShown(shown + PAGE)}>
            <Plural
              value={Math.min(PAGE, trades.length - shown)}
              one="Show # more trade"
              other="Show # more trades"
            />
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}
