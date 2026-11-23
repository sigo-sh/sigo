// 策略页首块「Running performance」（SIGLA-1881，稿 `web-strategy`；2026-11-18 策略 UI 评审试点改版）：容器走 uikit Panel，
// 合计用 StatTile（模式徽标 + Net PnL / 收益与今日），实盘（真钱）与模拟（模拟资金）分开不相加、只列有数据的模式；下面每个部署
// 一行（模式 · 市场 + 一句出处 · 状态 · 迷你权益曲线 · 收益与净盈亏），整行进部署页，行间不画线、已停止的不变淡。没有在跑的部署时
// 给一句空态。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";

import type { BotView } from "@sigla/bot";
import { formatDate } from "@sigla/shared-kernel";
import type { DeploymentRun, ModeRun, StrategyDetail } from "@sigla/strategy";
import { PAUSE_REASON, runTally, STOP_REASON } from "@sigla/strategy/shell";
import { cn, Panel, StatTile } from "@sigla/uikit";

import { EquitySpark, InfoTip, ModeBadge, StatusDot } from "@/platform/strategy/StrategyBadges";
import {
  marketLabel,
  pnlTone,
  runStatus,
  signedPct,
  signedQuote,
} from "@/platform/strategy/strategyDisplay";

const COLS = "grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_104px_112px_14px]";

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

function statusLine(i18n: I18n, run: DeploymentRun): { title: string; reason: string | null } {
  const status = runStatus(run.deployment);
  if (status.kind === "running") return { title: i18n._(msg`Running`), reason: null };
  if (status.kind === "paused") {
    return {
      title: i18n._(msg`Paused`),
      reason: status.reason === null ? null : i18n._(PAUSE_REASON[status.reason]),
    };
  }
  const { stopReason, stoppedAt } = run.deployment;
  const when = stoppedAt === null ? null : formatDate(stoppedAt, i18n.locale);
  const why = stopReason === null ? null : i18n._(STOP_REASON[stopReason]);
  return {
    title: i18n._(msg`Stopped`),
    reason:
      why !== null && when !== null
        ? i18n._(msg({ message: `${ph({ why })}, ${ph({ when })}` }))
        : (why ?? when),
  };
}

/** 部署的出处一句：在跑的写「started <日期> by <谁>」，已停止的写起止日期；前面带版本号。 */
function runMeta(
  i18n: I18n,
  run: DeploymentRun,
  versionNumber: number | null,
  bots: ReadonlyMap<string, BotView>,
): string {
  const { deployment } = run;
  const started = formatDate(deployment.startedAt, i18n.locale);
  const { provenance } = deployment;
  const span =
    deployment.stoppedAt !== null
      ? `${started} – ${formatDate(deployment.stoppedAt, i18n.locale)}`
      : provenance === null
        ? i18n._(msg({ message: `started ${ph({ started })}` }))
        : provenance.kind === "user"
          ? i18n._(msg({ message: `started ${ph({ started })} by you` }))
          : i18n._(
              msg({
                message: `started ${ph({ started })} by ${ph({ name: bots.get(provenance.botId)?.name ?? i18n._(msg`a bot`) })}`,
              }),
            );
  return versionNumber === null ? span : `v${versionNumber} · ${span}`;
}

function RunRow({
  run,
  versionNumber,
  bots,
}: {
  readonly run: DeploymentRun;
  readonly versionNumber: number | null;
  readonly bots: ReadonlyMap<string, BotView>;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const { deployment } = run;
  const { config } = deployment;
  const status = runStatus(deployment);
  const line = statusLine(i18n, run);
  const market = marketLabel(config);
  const started = formatDate(deployment.startedAt, i18n.locale);
  const modeLabel = deployment.mode === "live" ? t`Live` : t`Paper`;
  const tone = pnlTone(run.returnPct);
  return (
    <Link
      to="/$locale/strategies/$scriptId/deployments/$deploymentId"
      params={{ locale, scriptId: deployment.scriptId, deploymentId: deployment.id }}
      role="row"
      aria-label={i18n._(
        msg({
          message: `Open ${ph({ mode: modeLabel })} deployment on ${ph({ market })}, ${ph({ status: line.title })}, ${ph({ ret: signedPct(run.returnPct) })}`,
        }),
      )}
      data-testid="strategy-run-row"
      className={cn(
        "hover:bg-fill-3 rounded-control grid min-h-13 items-center gap-3 px-3 py-1.5 transition-colors",
        COLS,
      )}
    >
      <span role="cell" className="flex min-w-0 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <ModeBadge mode={deployment.mode} />
          <span className="text-body truncate font-medium">{market}</span>
        </span>
        <span className="text-muted-foreground text-label truncate">
          {runMeta(i18n, run, versionNumber, bots)}
        </span>
      </span>
      <span role="cell" className="flex min-w-0 flex-col gap-0.5">
        <span
          className={cn(
            "text-body flex items-center gap-2",
            status.kind === "paused" && "text-warning",
            status.kind === "stopped" && "text-muted-foreground",
          )}
        >
          <StatusDot status={status.kind} />
          {line.title}
        </span>
        {line.reason === null || line.reason === "" ? null : (
          <span className="text-muted-foreground text-label truncate pl-3.5">{line.reason}</span>
        )}
      </span>
      <span role="cell" className="flex items-center">
        <EquitySpark
          points={run.curve}
          base={config.initialCapital}
          label={i18n._(
            msg({
              message: `${ph({ mode: modeLabel })} equity since ${ph({ started })}, ${ph({ ret: signedPct(run.returnPct) })}`,
            }),
          )}
        />
      </span>
      <span role="cell" className="flex flex-col items-end gap-0.5">
        <span className={cn("text-body font-medium", tone)}>{signedPct(run.returnPct)}</span>
        <span className={cn("text-label", pnlTone(run.netPnl))}>
          {`${signedQuote(run.netPnl)} USDC`}
        </span>
      </span>
      <ChevronRight className="text-text-3 size-3.5" aria-hidden="true" />
    </Link>
  );
}

export function RunningPerformance({
  detail,
  bots,
}: {
  readonly detail: StrategyDetail;
  readonly bots: ReadonlyMap<string, BotView>;
}) {
  const { t } = useLingui();
  const { performance, deploymentRuns, versions } = detail;
  const { running, paused } = runTally(deploymentRuns);
  const active = performance.live !== null || performance.paper !== null;
  const versionNumber = (versionId: string) =>
    versions.find((version) => version.id === versionId)?.number ?? null;
  return (
    <Panel
      flush
      data-testid="strategy-running-performance"
      title={
        <span className="inline-flex items-center gap-1.5">
          {t`Running performance`}
          <InfoTip
            label={t`About these figures`}
            title={t`Running performance`}
            points={[
              t`Live is real money on your Hyperliquid account. Paper is simulated, so it’s never added to live.`,
              t`Net PnL is after fees and funding.`,
              t`Totals count running and paused deployments. Stopped ones stay in the list.`,
            ]}
          />
        </span>
      }
      actions={
        <span className="text-muted-foreground text-label">
          <Plural value={running} one="# running" other="# running" />
          {paused > 0 ? (
            <>
              {" · "}
              <Plural value={paused} one="# paused" other="# paused" />
            </>
          ) : null}
          {detail.stoppedDeployments > 0 ? (
            <>
              {" · "}
              <Plural value={detail.stoppedDeployments} one="# stopped" other="# stopped" />
            </>
          ) : null}
        </span>
      }
    >
      {active ? (
        <dl className="bg-border border-border m-0 grid auto-cols-fr grid-flow-col gap-px border-b">
          {performance.live === null ? null : <ModeTotals mode="live" totals={performance.live} />}
          {performance.paper === null ? null : (
            <ModeTotals mode="paper" totals={performance.paper} />
          )}
        </dl>
      ) : (
        <div
          className={cn(
            "p-panel-p flex flex-col gap-1",
            deploymentRuns.length > 0 && "border-border border-b",
          )}
        >
          <span className="text-body font-medium">{t`Not running`}</span>
          <span className="text-muted-foreground text-label">{t`Start paper trading to track it here.`}</span>
        </div>
      )}
      {deploymentRuns.length === 0 ? null : (
        <div
          role="table"
          aria-label={t`Deployments of this strategy`}
          className="flex flex-col p-1 pb-1.5"
        >
          <div
            role="row"
            className={cn(
              "text-muted-foreground text-caption grid h-8 items-center gap-3 px-3",
              COLS,
            )}
          >
            <span role="columnheader">{t`Deployment`}</span>
            <span role="columnheader">{t`Status`}</span>
            <span role="columnheader">{t`Equity`}</span>
            <span role="columnheader" className="text-right">{t`Return`}</span>
            <span />
          </div>
          {deploymentRuns.map((run) => (
            <RunRow
              key={run.deployment.id}
              run={run}
              versionNumber={versionNumber(run.deployment.versionId)}
              bots={bots}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}
