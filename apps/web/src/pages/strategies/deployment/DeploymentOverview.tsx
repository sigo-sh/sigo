// 部署页的账户格与权益曲线（SIGLA-1882，稿 `web-deployment`；2026-11-18 策略 UI 评审第 1 批）：uikit StatTile 一排三格（2026-11-23
// 策略稿裁决 #3 方案 A：页顶只放现状，Net PnL / Return 挪进 Performance 的 Return 格）——Equity（副值 = 初始资金）· Drawdown from peak
//（自峰值回撤，副值 = 上限与峰值；占上限 ≥ 100% 跌色、≥ 70% 警示色）· Position（副值 = 开仓价与未实现盈亏）；下面一张权益曲线（uikit Panel，图例在标题栏右侧），虚线 = 峰值，设了回撤上限再加一条「到这里自动停止」的
// 跌色虚线。数字都是 strategy 侧算好的（`deploymentStandingOf` / `DeploymentAccount`），这里只格式化。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatChartDate,
  formatOfficialQuote,
  formatPercent,
  safeBN,
  withThousands,
} from "@sigla/shared-kernel";
import {
  useDeploymentEquity,
  type Deployment,
  type DeploymentAccount,
  type DeploymentStanding,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { cn, Panel, StatTile } from "@sigla/uikit";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { signedQuote } from "@/platform/strategy/strategyDisplay";

import { StrategyEquityChart } from "../StrategyEquityChart";
import { capLabel, flatPositionNote, positionLabel, statTone } from "./deploymentCopy";

const pct = (value: string) => `${withThousands(formatPercent(value, 2))}%`;

/** 回撤占上限的颜色：触到上限跌色、过七成警示色，其余前景色。 */
function capTone(capUsedPct: string | null): "danger" | "warning" | "normal" {
  if (capUsedPct === null) return "normal";
  const used = safeBN(capUsedPct);
  if (used.gte(100)) return "danger";
  return used.gte(70) ? "warning" : "normal";
}

function Usdc({ value }: { readonly value: string }) {
  return (
    <>
      {value}
      <span className="text-label text-muted-foreground ml-1.5 font-normal">{"USDC"}</span>
    </>
  );
}

export function AccountCards({
  deployment,
  account,
  standing,
}: {
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
  readonly standing: DeploymentStanding;
}) {
  const { t, i18n } = useLingui();
  const { config, maxDrawdownPct } = deployment;
  const tone = capTone(standing.capUsedPct);
  const { position } = account;
  const note = position === null ? flatPositionNote(i18n, deployment) : null;
  const peak = formatOfficialQuote(deployment.peakEquity);
  return (
    <dl className="rounded-container bg-border border-border m-0 grid grid-cols-3 gap-px overflow-hidden border">
      <StatTile
        data-testid="deployment-card-equity"
        label={t`Equity`}
        value={<Usdc value={formatOfficialQuote(account.equity)} />}
        change={i18n._(
          msg({ message: `From ${ph({ capital: formatOfficialQuote(config.initialCapital) })}` }),
        )}
      />
      <StatTile
        data-testid="deployment-card-drawdown"
        label={t`Drawdown from peak`}
        value={
          <span
            className={cn(
              tone === "danger" && "text-destructive",
              tone === "warning" && "text-warning",
            )}
          >
            {pct(standing.drawdownPct)}
          </span>
        }
        change={
          maxDrawdownPct === null
            ? i18n._(msg({ message: `No cap · peak ${ph({ peak })}` }))
            : i18n._(
                msg({
                  message: `of ${ph({ cap: capLabel(maxDrawdownPct) })}% cap · peak ${ph({ peak })}`,
                }),
              )
        }
      />
      {position === null ? (
        <StatTile
          data-testid="deployment-card-position"
          label={t`Position`}
          value={<span className="text-muted-foreground">{t`No position`}</span>}
          change={note ?? "—"}
        />
      ) : (
        <StatTile
          data-testid="deployment-card-position"
          label={t`Position`}
          value={
            <span className={position.direction === "long" ? "text-long" : "text-short"}>
              {positionLabel(i18n, position.direction, position.size, config.coin)}
            </span>
          }
          change={i18n._(
            msg({
              message: `Entry ${ph({ entry: formatOfficialQuote(position.entryPrice) })} · ${ph({ upnl: signedQuote(position.unrealizedPnl) })} USDC`,
            }),
          )}
          tone={statTone(position.unrealizedPnl)}
        />
      )}
    </dl>
  );
}

function LegendLine({ className }: { readonly className: string }) {
  return <span aria-hidden="true" className={cn("inline-block w-3", className)} />;
}

export function EquityCard({
  session,
  deployment,
  account,
  standing,
}: {
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
  readonly standing: DeploymentStanding;
}) {
  const { t, i18n } = useLingui();
  const curve = useDeploymentEquity(session, deployment.id, ACTIVE_MARKET_DATA_DEMAND);
  const peak = formatOfficialQuote(deployment.peakEquity);
  const stop = standing.stopEquity === null ? null : formatOfficialQuote(standing.stopEquity);
  const started = formatChartDate(deployment.startedAt, i18n.locale, { withTime: false });
  const points = (curve.data ?? []).map((point) => ({ time: point.time, equity: point.equity }));
  return (
    <Panel
      flush
      title={t`Equity`}
      data-testid="deployment-equity"
      actions={
        <span className="text-muted-foreground text-label flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <LegendLine className="bg-chart-1 h-0.5" />
            {t`Equity`}
          </span>
          <span className="flex items-center gap-1.5">
            <LegendLine className="border-muted-foreground border-t border-dashed" />
            {i18n._(msg({ message: `Peak ${ph({ peak })}` }))}
          </span>
          {stop === null ? null : (
            <span className="flex items-center gap-1.5">
              <LegendLine className="border-destructive border-t border-dashed" />
              {i18n._(msg({ message: `Stops at ${ph({ stop })}` }))}
            </span>
          )}
        </span>
      }
    >
      <div className="px-2 pt-2 pb-3">
        {curve.data === undefined ? (
          <Skeleton className="h-50" />
        ) : points.length < 2 ? (
          <p className="text-muted-foreground text-body m-0 flex h-50 items-center justify-center">
            {t`The curve starts after the first close.`}
          </p>
        ) : (
          <StrategyEquityChart
            height={200}
            points={points}
            references={[
              { value: deployment.peakEquity, tone: "muted", label: t`Peak` },
              ...(standing.stopEquity === null
                ? []
                : [{ value: standing.stopEquity, tone: "destructive" as const, label: t`Stop` }]),
            ]}
            ariaLabel={i18n._(
              msg({
                message: `Equity since ${ph({ started })}, from ${ph({ capital: formatOfficialQuote(deployment.config.initialCapital) })} to ${ph({ equity: formatOfficialQuote(account.equity) })} USDC`,
              }),
            )}
          />
        )}
      </div>
    </Panel>
  );
}
