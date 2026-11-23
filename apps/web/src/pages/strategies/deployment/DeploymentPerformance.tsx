// 部署页的 Performance（SIGLA-1882，稿 `web-deployment`）：和回测报告同名同口径的指标（不满 30 天的年化类为「—」）+ 两张小图：
// 每笔净盈亏分桶（亏的桶跌色、赚的桶涨色，柱顶标笔数）与最近 30 个 UTC 日的每日盈亏（正负分向，柱端标金额）。数字是 strategy 侧算好的
//（`useDeploymentPerformance` / `dailyPnlSummaryOf`），喂图前换成数只为画坐标。
// 2026-11-18 策略 UI 评审第 1 批：容器走 uikit Panel，其余比率收进默认收起的 More metrics；图上不挂 ⓘ，本块只留标题旁一个口径 ⓘ
//（实盘再加一条与回测的口径差）。2026-11-23 策略稿裁决 #3（方案 A）：主视图 4 格与回测报告同一组同顺序——Return（副值 = Net PnL）/
// Max drawdown / Win rate（带笔数）/ Profit factor；More metrics 两壳统一 6 项：Payoff ratio / Annualized / Sharpe / Sortino / Calmar /
// Won · lost（年化类不满 30 天为「—」）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";
import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  ReferenceLine,
  XAxis,
  YAxis,
  type LabelProps,
} from "recharts";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatChartDate,
  formatPercent,
  safeBN,
  withThousands,
} from "@sigla/shared-kernel";
import {
  useDeploymentPerformance,
  type DailyPnl,
  type Deployment,
  type DeploymentStanding,
  type DeploymentStats,
  type PnlBucket,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { dailyPnlSummaryOf } from "@sigla/strategy/shell";
import { cn, Panel, StatTile } from "@sigla/uikit";
import { ChartContainer, type ChartConfig } from "@sigla/uikit/ui/chart";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@sigla/uikit/ui/collapsible";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { InfoTip } from "@/platform/strategy/StrategyBadges";
import { signedPct, signedQuote } from "@/platform/strategy/strategyDisplay";

import { statTone } from "./deploymentCopy";

const CHART_CONFIG = {} satisfies ChartConfig;
const CHART_HEIGHT = "h-30";
const TICK = { fontSize: 11, fill: "var(--muted-foreground)" } as const;

const pct = (value: string | null) =>
  value === null ? null : `${withThousands(formatPercent(value, 2))}%`;
const ratio = (value: string | null) =>
  value === null ? null : withThousands(formatPercent(value, 2));
const plot = (value: string) => safeBN(value).toNumber();

/** More metrics 里的一格：标签 + 数（没有为「—」）+ 一句口径。 */
function Metric({
  label,
  value,
  sub,
}: {
  readonly label: string;
  /** null = 还没有（显示「—」）。 */
  readonly value: string | null;
  readonly sub: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-muted-foreground text-caption">{label}</dt>
      <dd className={cn("text-body m-0 font-medium", value === null && "text-text-3")}>
        {value ?? "—"}
      </dd>
      <dd className="text-muted-foreground text-caption m-0 truncate">{sub}</dd>
    </div>
  );
}

/** 主视图 4 格：和回测报告同一组同顺序。Return 与 Net PnL 取部署页顶部同一份 `standing`（两处数一致）。 */
function CoreStats({
  stats,
  standing,
}: {
  readonly stats: DeploymentStats;
  readonly standing: DeploymentStanding;
}) {
  const { t, i18n } = useLingui();
  return (
    <dl className="bg-border border-border m-0 grid grid-cols-4 gap-px border-b">
      <StatTile
        data-testid="deployment-stat-return"
        label={t`Return`}
        value={signedPct(standing.returnPct)}
        change={i18n._(
          msg({ message: `Net PnL ${ph({ pnl: signedQuote(standing.returnAbs) })} USDC` }),
        )}
        tone={statTone(standing.returnPct)}
      />
      <StatTile
        label={t`Max drawdown`}
        value={pct(stats.maxDrawdownPct) ?? "—"}
        change={t`Peak to trough since start`}
      />
      <StatTile
        label={t`Win rate`}
        value={pct(stats.winRatePct) ?? "—"}
        change={i18n._(
          msg({
            message: `${ph({ trades: stats.tradeCount })} trades · ${ph({ won: stats.winningTrades })} won`,
          }),
        )}
      />
      <StatTile
        label={t`Profit factor`}
        value={ratio(stats.profitFactor) ?? "—"}
        change={t`Gross profit ÷ gross loss`}
      />
    </dl>
  );
}

/** 其余比率：默认收起。 */
function MoreMetrics({ stats }: { readonly stats: DeploymentStats }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const later = t`Shown after 30 days`;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="border-border border-t p-1">
      <CollapsibleTrigger
        className="text-muted-foreground text-label hover:bg-fill-3 hover:text-foreground rounded-control flex h-8 w-full items-center gap-1.5 px-3 font-medium transition-colors"
        data-testid="deployment-more-metrics"
      >
        {open ? t`Fewer metrics` : t`More metrics`}
        <ChevronDown
          className={cn("size-3.5 transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl className="m-0 grid grid-cols-3 gap-3 px-3 pt-2 pb-3">
          <Metric
            label={t`Payoff ratio`}
            value={ratio(stats.payoffRatio)}
            sub={t`Avg win ÷ avg loss`}
          />
          <Metric
            label={t`Annualized`}
            value={stats.annualizedReturnPct === null ? null : signedPct(stats.annualizedReturnPct)}
            sub={stats.annualizedReturnPct === null ? later : t`Return per year since start`}
          />
          <Metric
            label={t`Sharpe`}
            value={ratio(stats.sharpeRatio)}
            sub={stats.sharpeRatio === null ? later : t`Return ÷ volatility`}
          />
          <Metric
            label={t`Sortino`}
            value={ratio(stats.sortinoRatio)}
            sub={stats.sortinoRatio === null ? later : t`Return ÷ downside volatility`}
          />
          <Metric
            label={t`Calmar`}
            value={ratio(stats.calmarRatio)}
            sub={stats.calmarRatio === null ? later : t`Annualized ÷ max drawdown`}
          />
          <Metric
            label={t`Won · lost`}
            value={`${stats.winningTrades} · ${stats.losingTrades}`}
            sub={t`Closed trades in profit · at a loss`}
          />
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}

function bucketLabel(bucket: PnlBucket): string {
  return `${withThousands(bucket.from)}…${withThousands(bucket.to)}`;
}

function PnlPerTrade({
  distribution,
  stats,
}: {
  readonly distribution: readonly PnlBucket[];
  readonly stats: DeploymentStats;
}) {
  const { t, i18n } = useLingui();
  const data = distribution.map((bucket) => ({
    label: bucketLabel(bucket),
    count: bucket.count,
    loss: safeBN(bucket.to).lte(0),
  }));
  return (
    <div className="border-border flex min-w-0 flex-col gap-2 border-r px-4 py-3">
      <div className="flex items-center gap-1.5">
        <span className="text-body font-medium">{t`PnL per trade`}</span>
        <span className="flex-1" />
        <span className="text-muted-foreground text-label">
          {i18n._(
            msg({
              message: `${ph({ won: stats.winningTrades })} won · ${ph({ lost: stats.losingTrades })} lost`,
            }),
          )}
        </span>
      </div>
      {data.length === 0 ? (
        <p
          className={cn(
            "text-muted-foreground text-body m-0 flex items-center justify-center",
            CHART_HEIGHT,
          )}
        >
          {t`No closed trades yet.`}
        </p>
      ) : (
        <div
          role="img"
          aria-label={i18n._(
            msg({
              message: `Closed trades by net PnL: ${ph({ buckets: data.map((bucket) => `${bucket.label}: ${bucket.count}`).join(", ") })}`,
            }),
          )}
          className={CHART_HEIGHT}
        >
          <ChartContainer config={CHART_CONFIG} className="aspect-auto h-full w-full">
            <BarChart data={data} margin={{ top: 16, right: 0, bottom: 0, left: 0 }}>
              <XAxis
                dataKey="label"
                interval={0}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
                tick={TICK}
              />
              <Bar dataKey="count" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                {data.map((bucket) => (
                  <Cell key={bucket.label} fill={bucket.loss ? "var(--short)" : "var(--long)"} />
                ))}
                <LabelList
                  dataKey="count"
                  position="top"
                  fontSize={11}
                  fill="var(--muted-foreground)"
                  formatter={(value) => (value === 0 ? "" : String(value))}
                />
              </Bar>
            </BarChart>
          </ChartContainer>
        </div>
      )}
    </div>
  );
}

/** 每日盈亏柱端的金额（`value` = 原始十进制串）：正的标在柱顶上方、负的标在柱底下方（不管 recharts 给的高是正是负）。 */
function DailyValueLabel({ x, y, width, height, value }: LabelProps) {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number"
  ) {
    return null;
  }
  const raw = String(value);
  const up = !safeBN(raw).isNegative();
  return (
    <text
      x={x + width / 2}
      y={up ? Math.min(y, y + height) - 4 : Math.max(y, y + height) + 12}
      textAnchor="middle"
      fontSize={11}
      fill={up ? "var(--long)" : "var(--short)"}
    >
      {signedQuote(raw)}
    </text>
  );
}

function DailyPnlChart({ daily }: { readonly daily: readonly DailyPnl[] }) {
  const { t, i18n } = useLingui();
  const summary = dailyPnlSummaryOf(daily);
  const data = daily.map((day) => ({
    label: formatChartDate(day.day, i18n.locale, { withTime: false }),
    pnl: plot(day.pnl),
    raw: day.pnl,
  }));
  return (
    <div className="flex min-w-0 flex-col gap-2 px-4 py-3">
      <div className="flex items-center gap-1.5">
        <span className="text-body font-medium">{t`Daily PnL`}</span>
        <span className="flex-1" />
        {summary.best === null || summary.worst === null ? null : (
          <span className="text-muted-foreground text-label">
            {i18n._(
              msg({
                message: `Best ${ph({ best: signedQuote(summary.best) })} · worst ${ph({ worst: signedQuote(summary.worst) })}`,
              }),
            )}
          </span>
        )}
      </div>
      {data.length === 0 ? (
        <p
          className={cn(
            "text-muted-foreground text-body m-0 flex items-center justify-center",
            CHART_HEIGHT,
          )}
        >
          {t`The first day shows after the first close.`}
        </p>
      ) : (
        <div
          role="img"
          aria-label={i18n._(
            msg({
              message: `Daily PnL: ${ph({ days: data.map((day) => `${day.label} ${signedQuote(day.raw)}`).join(", ") })}`,
            }),
          )}
          className={CHART_HEIGHT}
        >
          <ChartContainer config={CHART_CONFIG} className="aspect-auto h-full w-full">
            <BarChart data={data} margin={{ top: 16, right: 0, bottom: 4, left: 0 }}>
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                minTickGap={16}
                tick={TICK}
              />
              <YAxis hide domain={["auto", "auto"]} />
              <ReferenceLine y={0} stroke="var(--border)" />
              <Bar dataKey="pnl" radius={2} isAnimationActive={false}>
                {data.map((day) => (
                  <Cell
                    key={day.label}
                    fill={safeBN(day.raw).isNegative() ? "var(--short)" : "var(--long)"}
                  />
                ))}
                <LabelList dataKey="raw" content={DailyValueLabel} />
              </Bar>
            </BarChart>
          </ChartContainer>
        </div>
      )}
    </div>
  );
}

export function PerformanceCard({
  session,
  deployment,
  standing,
}: {
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
  readonly standing: DeploymentStanding;
}) {
  const { t, i18n } = useLingui();
  const performance = useDeploymentPerformance(session, deployment.id, ACTIVE_MARKET_DATA_DEMAND);
  const started = formatChartDate(deployment.startedAt, i18n.locale, { withTime: false });
  const data = performance.data;
  const live = deployment.mode === "live";
  return (
    <Panel
      flush
      data-testid="deployment-performance"
      title={
        <span className="inline-flex items-center gap-1.5">
          {t`Performance`}
          <InfoTip
            label={t`About these figures`}
            title={t`Performance`}
            points={[
              t`Net PnL is after fees and funding.`,
              t`Same metrics as backtest reports, so you can compare. Annualized return, Sharpe, Sortino and Calmar appear after 30 days.`,
              ...(live
                ? [
                    t`Live differs from backtests: exit orders trigger on the mark price, a triggered market stop can slip up to 10%, and IOC orders may fill partially.`,
                    t`A safety stop at your drawdown cap stays on Hyperliquid; backtests check the cap at each close.`,
                  ]
                : []),
            ]}
          />
        </span>
      }
      actions={
        data === undefined ? undefined : (
          <span className="text-muted-foreground text-label">
            {i18n._(msg({ message: `Since ${ph({ started })}` }))}
            {" · "}
            <Plural value={data.stats.tradeCount} one="# closed trade" other="# closed trades" />
          </span>
        )
      }
    >
      {data === undefined ? (
        performance.isError ? (
          <p className="text-muted-foreground text-body p-panel-p m-0">{t`Couldn’t load performance. Please try again in a moment.`}</p>
        ) : (
          <Skeleton className="m-4 h-60" />
        )
      ) : (
        <>
          <CoreStats stats={data.stats} standing={standing} />
          <div className="grid grid-cols-2">
            <PnlPerTrade distribution={data.distribution} stats={data.stats} />
            <DailyPnlChart daily={data.daily} />
          </div>
          <MoreMetrics stats={data.stats} />
        </>
      )}
    </Panel>
  );
}
