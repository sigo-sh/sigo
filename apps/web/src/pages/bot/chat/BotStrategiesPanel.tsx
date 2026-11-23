// 检查栏的 Strategies 页签（SIGLA-2190，稿 `web-bot-chat` inspector = strategies）：这个 bot 在对话里写出的策略（按出处反查）。
// 顶部实盘与模拟各自合计（Paper 是模拟资金，不相加，同策略页）；每个策略一行：迷你权益曲线 + 每个在跑的部署一小行（模式 / 状态 /
// 收益），没在跑的看最近一次回测；整行进策略页。底部 See all 进按这个 Bot 筛过的策略列表、一句「删 bot 不停它们」，运行方式收进 ⓘ。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { DeploymentMode, StrategyListItem, StrategyListSummary } from "@sigla/strategy";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { EquitySpark, InfoTip, ModeBadge, StatusDot } from "@/platform/strategy/StrategyBadges";
import {
  backtestLine,
  pnlTone,
  runStatus,
  signedPct,
  signedQuote,
} from "@/platform/strategy/strategyDisplay";

const SPARK = { width: 64, height: 20 };
const MODES: readonly DeploymentMode[] = ["live", "paper"];

export function BotStrategiesPanel({
  botId,
  scripts,
  summary,
}: {
  botId: string;
  scripts: readonly StrategyListItem[];
  summary: StrategyListSummary;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const totals = MODES.flatMap((mode) => {
    const total = summary[mode];
    return total === null ? [] : [{ mode, total }];
  });
  return (
    <div className="flex flex-col gap-3" data-testid="bot-inspector-strategies">
      {totals.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {totals.map(({ mode, total }) => (
            <div
              key={mode}
              className="border-border rounded-container flex flex-col gap-0.5 border px-3 py-2.5"
              data-testid={`bot-strategies-total-${mode}`}
            >
              <span className="text-muted-foreground text-label flex items-center gap-1.5 leading-4">
                <ModeBadge mode={mode} />
                {t`PnL`}
              </span>
              <span
                className={cn(
                  "text-body leading-5 font-medium tabular-nums",
                  pnlTone(total.netPnl),
                )}
              >
                {signedQuote(total.netPnl)}{" "}
                <span className="text-muted-foreground text-label font-normal">{"USDC"}</span>
              </span>
              <span className="text-muted-foreground text-label leading-4">
                {t({ message: "Today", context: "bot-strategy-day" })}{" "}
                <span className={cn("tabular-nums", pnlTone(total.todayPnl))}>
                  {signedQuote(total.todayPnl)}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="border-border divide-hair rounded-container flex flex-col divide-y overflow-hidden border">
        {scripts.map((item) => (
          <StrategyRow key={item.script.id} item={item} />
        ))}
      </div>
      <Button asChild variant="outline" className="w-full">
        <Link
          to="/$locale/strategies"
          params={{ locale }}
          search={{ bot: botId }}
          data-testid="bot-strategies-all"
        >
          {t`See all in Strategies`}
        </Link>
      </Button>
      <span className="text-muted-foreground text-label flex items-center gap-1.5 leading-4">
        {t`Deleting this bot doesn’t stop them.`}
        <InfoTip
          label={t`How strategies run`}
          title={t`How strategies run`}
          points={[
            t`Strategies run on Sigla’s servers at each candle close.`,
            t`They never call the model, so they cost no model credit.`,
          ]}
        />
      </span>
    </div>
  );
}

function StrategyRow({ item }: { item: StrategyListItem }) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const curve = item.performance.live ?? item.performance.paper;
  const name = item.script.name;
  function idleLine(idle: StrategyListItem): string {
    const backtest = idle.latestBacktest === null ? null : backtestLine(idle.latestBacktest);
    if (backtest === null) return t`Not running · No backtest yet`;
    if (backtest.kind === "failed") return t`Not running · Last backtest failed`;
    const ret = signedPct(backtest.returnPct);
    return i18n._(msg({ message: `Not running · Last backtest ${ph({ ret })}` }));
  }
  return (
    <Link
      to="/$locale/strategies/$scriptId"
      params={{ locale, scriptId: item.script.id }}
      aria-label={i18n._(msg({ message: `Open ${ph({ name })}` }))}
      className="hover:bg-fill-3 flex flex-col gap-1.5 p-3 transition-colors"
      data-testid={`bot-strategy-${item.script.id}`}
    >
      <span className="flex items-center justify-between gap-3">
        <span className="text-body truncate leading-5 font-medium">{name}</span>
        {curve !== null && (
          <EquitySpark
            points={curve.curve}
            base={curve.capital}
            label={i18n._(msg({ message: `Equity, ${ph({ ret: signedPct(curve.returnPct) })}` }))}
            geometry={SPARK}
          />
        )}
      </span>
      {item.activeRuns.length === 0 ? (
        <span className="text-text-3 text-label leading-4">{idleLine(item)}</span>
      ) : (
        item.activeRuns.map((run) => {
          const status = runStatus(run.deployment);
          return (
            <span
              key={run.deployment.id}
              className="text-label flex items-center gap-1.5 leading-4"
              data-testid={`bot-strategy-run-${run.deployment.id}`}
            >
              <ModeBadge mode={run.deployment.mode} />
              <StatusDot status={status.kind} />
              <span className={status.kind === "paused" ? "text-warning" : "text-muted-foreground"}>
                {status.kind === "paused" ? t`Paused` : t`Running`}
              </span>
              <span className={cn("ml-auto tabular-nums", pnlTone(run.returnPct))}>
                {signedPct(run.returnPct)}
              </span>
              <span className={cn("tabular-nums", pnlTone(run.netPnl))}>
                {signedQuote(run.netPnl)}
              </span>
            </span>
          );
        })
      )}
    </Link>
  );
}
