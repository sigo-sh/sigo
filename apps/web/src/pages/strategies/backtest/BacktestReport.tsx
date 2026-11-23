// 回测页右栏（SIGLA-1881，稿 `web-strategy-backtest`；2026-11-18 策略 UI 评审第 2 批）：还没跑 = 空态；在跑 = 进度卡 + 骨架；失败 =
// 一句人话 + Fix with AI / 打开策略，错误码、出错 K 线与源码摘录收进默认收起的 Details；完成 = 区间截短提示 → uikit Panel「Result」
//（四个核心数：Return 带 Net PnL / Max drawdown / Win rate 带笔数 / Profit factor，其余收进默认收起的 More metrics）→ 前 70% / 后 30%
//（SIG-211）→ 权益曲线（对照买入持有）→ 逐笔交易。数据修订号与引擎版本不上主页面；复用的结果在 Result 标题栏右侧标一个徽标。本页 ⓘ 两个：这里的 Result 口径、
// 左栏的 Fee tier。数字都是 strategy 侧算好的，壳只格式化。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Bot, ChevronDown, FlaskConical } from "lucide-react";

import { formatDate, formatDateTime, formatPercent, withThousands } from "@sigla/shared-kernel";
import type { BacktestDetails, BacktestRecord, BacktestSummary } from "@sigla/strategy";
import { backtestFailureLabel, backtestNetChangeOf, scriptLines } from "@sigla/strategy/shell";
import { cn, Panel, StatTile } from "@sigla/uikit";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@sigla/uikit/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@sigla/uikit/ui/empty";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { InfoTip } from "@/platform/strategy/StrategyBadges";
import { pnlTone, signedPct, signedQuote } from "@/platform/strategy/strategyDisplay";

import { StrategyEquityChart } from "../StrategyEquityChart";
import type { RunningSummary } from "./BacktestConfig";
import { BacktestMoreMetrics } from "./BacktestMetrics";
import { BacktestSampleSplit } from "./BacktestSampleSplit";
import { BacktestTrades } from "./BacktestTrades";
import { MarketCoverageNote } from "./MarketCoverageNote";

const pct = (value: string | null) =>
  value === null ? "—" : `${withThousands(formatPercent(value, 2))}%`;
const ratio = (value: string | null) =>
  value === null ? "—" : withThousands(formatPercent(value, 2));

/** StatTile 的副值色调：按正负取 long / short，零为 muted。 */
function statTone(value: string): "long" | "short" | "muted" {
  const tone = pnlTone(value);
  return tone === "text-long" ? "long" : tone === "text-short" ? "short" : "muted";
}

export function BacktestEmpty() {
  const { t } = useLingui();
  return (
    <Empty className="rounded-container ring-border ring-1 ring-inset">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FlaskConical aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{t`No results yet`}</EmptyTitle>
        <EmptyDescription>{t`Set up the run on the left, then run the backtest.`}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function BacktestRunning({ summary }: { readonly summary: RunningSummary }) {
  const { t, i18n } = useLingui();
  const span =
    summary.from === null || summary.to === null
      ? null
      : `${formatDate(summary.from, i18n.locale)} – ${formatDate(summary.to, i18n.locale)}`;
  return (
    <div className="flex flex-col gap-4" data-testid="strategy-backtest-running">
      <Panel>
        <div className="flex items-center gap-3">
          <Spinner />
          <span className="flex flex-col">
            <span className="text-body font-medium">{t`Running backtest`}</span>
            <span className="text-muted-foreground text-label">
              {span === null ? `v${summary.versionNumber}` : `v${summary.versionNumber} · ${span}`}
            </span>
          </span>
        </div>
      </Panel>
      <div className="grid grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((slot) => (
          <Skeleton key={slot} className="h-23" />
        ))}
      </div>
      <Skeleton className="h-65" />
      <Skeleton className="h-45" />
    </div>
  );
}

export function BacktestFailed({
  record,
  source,
  versionNumber,
  scriptId,
  botId,
  scriptName,
}: {
  readonly record: BacktestRecord;
  /** 那个版本的源码（摘出错那几行）；还没拿到为 null。 */
  readonly source: string | null;
  readonly versionNumber: number | null;
  readonly scriptId: string;
  readonly botId: string | null;
  readonly scriptName: string;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const [open, setOpen] = useState(false);
  const failed = record.outcome.status === "failed" ? record.outcome.error : null;
  const failedAt = failed?.location ?? null;
  const lines = scriptLines(
    source ?? "",
    failed === null || failedAt === null ? [] : [{ ...failedAt, message: failed.message }],
  );
  if (record.outcome.status !== "failed") return null;
  const { error } = record.outcome;
  const location = error.location;
  const excerpt =
    location === null || source === null
      ? []
      : lines.filter((line) => Math.abs(line.number - location.line) <= 2);
  // 一句人话：脚本出错写到哪一行，其余写失败原因的人话标签（错误码收进 Details）
  const sentence =
    location === null
      ? i18n._(
          msg({
            message: `${ph({ reason: i18n._(backtestFailureLabel(error.code)) })}: ${ph({ message: error.message })}`,
          }),
        )
      : i18n._(
          msg({
            message: `The script failed at line ${ph({ line: location.line })}: ${ph({ message: error.message })}`,
          }),
        );
  const facts = [
    error.code,
    location === null
      ? null
      : i18n._(
          msg({
            message: `Line ${ph({ line: location.line })}:${ph({ column: location.column })}`,
          }),
        ),
    error.barTime === null
      ? null
      : i18n._(
          msg({
            message: `Candle ${ph({ when: formatDateTime(error.barTime, i18n.locale) })} UTC`,
          }),
        ),
  ].filter((part) => part !== null);
  const draft = i18n._(
    msg({
      message: `Fix the error in my strategy “${ph({ name: scriptName })}”: ${ph({ error: error.message })}`,
    }),
  );
  return (
    <div
      role="alert"
      data-testid="strategy-backtest-failed"
      className="rounded-container ring-destructive/40 p-panel-p flex flex-col gap-3 ring-1 ring-inset"
    >
      <span className="text-title text-destructive font-semibold">{t`Backtest failed`}</span>
      <span className="text-body break-words">{sentence}</span>
      <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-2">
        <CollapsibleTrigger
          className="text-muted-foreground text-label hover:text-foreground inline-flex w-fit items-center gap-1.5 font-medium transition-colors"
          data-testid="strategy-backtest-failure-details"
        >
          {t`Details`}
          <ChevronDown
            className={cn("size-3.5 transition-transform", open && "rotate-180")}
            aria-hidden="true"
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-2">
          <span className="text-muted-foreground text-label font-mono">{facts.join(" · ")}</span>
          {excerpt.length === 0 ? null : (
            <div className="bg-fill-3 rounded-control text-label overflow-x-auto py-1.5 font-mono leading-5">
              {excerpt.map((line) => (
                <div
                  key={line.number}
                  className={cn("flex", line.issues.length > 0 && "bg-destructive/10")}
                >
                  <span className="text-text-3 w-10 shrink-0 pr-3 text-right select-none">
                    {line.number}
                  </span>
                  <span className="whitespace-pre">{line.text === "" ? " " : line.text}</span>
                </div>
              ))}
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>
      <span className="flex flex-wrap items-center gap-2">
        <Button asChild variant="primary" leftIcon={<Bot aria-hidden="true" />}>
          {botId === null ? (
            <Link to="/$locale/bot" params={{ locale }}>
              {t`Fix with AI`}
            </Link>
          ) : (
            <Link to="/$locale/bot/$botId" params={{ locale, botId }} search={{ draft }}>
              {t`Fix with AI`}
            </Link>
          )}
        </Button>
        <Button asChild variant="secondary">
          <Link to="/$locale/strategies/$scriptId" params={{ locale, scriptId }}>
            {versionNumber === null
              ? t`Open strategy`
              : i18n._(msg({ message: `Open v${ph({ number: versionNumber })} strategy` }))}
          </Link>
        </Button>
        <span className="flex-1" />
        <span className="text-muted-foreground text-label">{t`Failed runs still count toward today’s limit.`}</span>
      </span>
    </div>
  );
}

/** 四个核心数：Return（副值 Net PnL）· Max drawdown · Win rate（副值笔数）· Profit factor。 */
function CoreStats({ summary }: { readonly summary: BacktestSummary }) {
  const { t, i18n } = useLingui();
  const netChange = backtestNetChangeOf(summary);
  // 摘要在场时净收益恒有值；类型上的 null 只对应「回测没跑完」。
  if (netChange === null) return null;
  return (
    <dl className="bg-border m-0 grid grid-cols-4 gap-px">
      <StatTile
        data-testid="strategy-backtest-return"
        label={t`Return`}
        value={
          <span className={pnlTone(summary.totalReturnPct)}>
            {signedPct(summary.totalReturnPct)}
          </span>
        }
        change={`${signedQuote(netChange)} USDC`}
        tone={statTone(netChange)}
      />
      <StatTile
        label={t`Max drawdown`}
        value={pct(summary.maxDrawdownPct)}
        change={t`From the equity peak`}
      />
      <StatTile
        label={t`Win rate`}
        value={pct(summary.winRatePct)}
        change={i18n._(
          msg({
            message: `${ph({ trades: summary.tradeCount })} trades · ${ph({ won: summary.winningTrades })} won`,
          }),
        )}
      />
      <StatTile
        label={t`Profit factor`}
        value={ratio(summary.profitFactor)}
        change={t`Gross profit ÷ gross loss`}
      />
    </dl>
  );
}

export function BacktestResult({
  record,
  details,
  versionNumber,
  reused,
}: {
  readonly record: BacktestRecord;
  readonly details: BacktestDetails | undefined;
  readonly versionNumber: number | null;
  readonly reused: boolean;
}) {
  const { t, i18n } = useLingui();
  if (record.outcome.status !== "completed") return null;
  const summary: BacktestSummary = record.outcome.result.summary;
  const { config } = record;
  const period = `${formatDate(record.range.from, i18n.locale)} – ${formatDate(record.range.to, i18n.locale)}`;
  return (
    <div className="flex flex-col gap-4" data-testid="strategy-backtest-result">
      {record.truncated ? (
        <Alert role="status">
          <AlertTitle>{t`Shorter than the range you asked for`}</AlertTitle>
          <AlertDescription>
            {i18n._(
              msg({
                message: `${ph({ market: `${config.coin} ${config.interval}` })} data starts ${ph({ date: formatDate(record.range.from, i18n.locale) })}.`,
              }),
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      <MarketCoverageNote record={record} />

      <Panel
        flush
        data-testid="strategy-backtest-summary"
        title={
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {t`Result`}
            <InfoTip
              label={t`About these results`}
              title={t`How results are counted`}
              points={[
                t`Return is after Hyperliquid fees, Sigla’s builder fee, slippage and funding.`,
                t`It includes a position still open at the end.`,
                t`Earlier 70% and Latest 30% split the range by time. If the rules only did well in the earlier part, they may fit the past rather than the market.`,
                t`Live trading can differ: real fills, delays and funding vary.`,
              ]}
            />
            <span className="text-muted-foreground text-label ml-1 truncate font-normal">
              {versionNumber === null ? period : `v${versionNumber} · ${period}`}
            </span>
          </span>
        }
        actions={
          <>
            {reused ? (
              <Badge
                variant="secondary"
                className="text-muted-foreground border-transparent"
                title={t`Same setup as an earlier run, so it didn’t count toward today’s limit.`}
              >
                {t`Reused result`}
              </Badge>
            ) : null}
            <span className="text-muted-foreground text-label">
              {formatDateTime(record.createdAt, i18n.locale)}
            </span>
          </>
        }
      >
        <CoreStats summary={summary} />
        <BacktestMoreMetrics summary={summary} />
      </Panel>

      <BacktestSampleSplit record={record} />

      <Panel
        flush
        data-testid="strategy-backtest-equity"
        title={t`Equity`}
        bodyClassName="px-2 pt-2 pb-3"
        actions={
          <span className="text-muted-foreground text-label flex items-center gap-4">
            <span className="flex items-center gap-1.5">
              <span className="bg-chart-1 h-0.5 w-3 rounded-full" aria-hidden="true" />
              {t`Strategy`}
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="border-muted-foreground w-3 border-t-2 border-dashed"
                aria-hidden="true"
              />
              {t`Buy & hold`}
            </span>
          </span>
        }
      >
        {details === undefined ? (
          <Skeleton className="h-55" />
        ) : (
          <StrategyEquityChart
            height={220}
            points={details.equityCurve.map((point) => ({
              time: point.time,
              equity: point.equity,
              compare: point.buyAndHold,
            }))}
            references={[
              { value: summary.initialCapital, tone: "solid", label: t`Initial capital` },
            ]}
            ariaLabel={i18n._(
              msg({
                message: `Equity curve: strategy ${ph({ ret: signedPct(summary.totalReturnPct) })} against buy and hold ${ph({ bh: signedPct(summary.buyAndHold.returnPct) })}`,
              }),
            )}
          />
        )}
      </Panel>

      {details === undefined ? (
        <Skeleton className="h-45" />
      ) : (
        <BacktestTrades trades={details.trades} />
      )}
    </div>
  );
}
