// 部署页底部的活动区（SIGLA-1882，稿 `web-deployment`）：Trades · Fills · Events 三个页签，只挂当前页签的查询（同 mobile）。
// Trades 的笔数来自 Performance 统计，Fills / Events 是分页拉的、没有总数（D3），不标数；Events 用详情带回的最近 100 条，再按时间插回
// 全部引擎更新（同 mobile，老的引擎更新不因超出 100 条而丢），末尾补一行「Started」。2026-11-18 策略 UI 评审第 1 批：容器走 uikit Panel；引擎更新并进 Events（事件行写升到哪版与变更说明），不再单开页签。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatChartDate } from "@sigla/shared-kernel";
import type { Deployment, DeploymentEvent, StrategyOwnerSession } from "@sigla/strategy";
import { cn, Panel } from "@sigla/uikit";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { eventRow, startedRow, type EventTone } from "./deploymentEvents";
import { FillList, TradeList } from "./DeploymentFills";

const ACTIVITY_TABS = ["trades", "fills", "events"] as const;
export type ActivityTab = (typeof ACTIVITY_TABS)[number];

const isActivityTab = (value: string): value is ActivityTab =>
  (ACTIVITY_TABS as readonly string[]).includes(value);

const DOT: Readonly<Record<EventTone, string>> = {
  warning: "bg-warning",
  destructive: "bg-destructive",
  muted: "bg-text-3",
};

function EventList({
  deployment,
  events,
  engineUpgrades,
  versionLabel,
  ruleName,
}: {
  readonly deployment: Deployment;
  /** 最近的事件，新的在前。 */
  readonly events: readonly DeploymentEvent[];
  /** 全部引擎更新（不论新旧）。 */
  readonly engineUpgrades: readonly DeploymentEvent[];
  readonly versionLabel: (versionId: string) => string;
  readonly ruleName: (ruleId: string) => string | null;
}) {
  const { t, i18n } = useLingui();
  // 最近事件里可能已带着引擎更新：先剔掉，再把全部引擎更新按时间插回去（新的在前；sort 稳定，同一时刻保持原序）
  const merged = [
    ...events.filter((event) => event.kind !== "engine_upgraded"),
    ...engineUpgrades,
  ].sort((a, b) => b.time - a.time);
  const rows = merged.flatMap((event, index) => {
    const row = eventRow(i18n, event, deployment, versionLabel, ruleName);
    return row === null
      ? []
      : [{ ...row, key: `${event.kind}-${event.time}-${index}`, time: event.time }];
  });
  const all = [
    ...rows,
    { ...startedRow(i18n, deployment), key: "started", time: deployment.startedAt },
  ];
  return (
    <ol aria-label={t`Events`} className="m-0 flex list-none flex-col p-0">
      {all.map((row) => (
        <li
          key={row.key}
          className="border-hair grid grid-cols-[112px_8px_minmax(0,1fr)] items-start gap-3 border-t px-4 py-2.5 first:border-t-0"
        >
          <span className="text-muted-foreground text-label">
            {formatChartDate(row.time, i18n.locale, { withTime: true })}
          </span>
          <span aria-hidden="true" className={cn("mt-1.5 size-2 rounded-full", DOT[row.tone])} />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-body font-medium">{row.title}</span>
            {row.body === null ? null : (
              <span className="text-muted-foreground text-label">{row.body}</span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function DeploymentActivity({
  anchorId,
  session,
  deployment,
  events,
  engineUpgrades,
  tradeCount,
  versionLabel,
  ruleName,
  tab,
  onTabChange,
}: {
  /** 区块的 id（横幅「See errors」滚到这里）。 */
  readonly anchorId: string;
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
  readonly events: readonly DeploymentEvent[];
  readonly engineUpgrades: readonly DeploymentEvent[];
  /** 平仓笔数（Performance 统计）；还没到为 null。 */
  readonly tradeCount: number | null;
  readonly versionLabel: (versionId: string) => string;
  readonly ruleName: (ruleId: string) => string | null;
  readonly tab: ActivityTab;
  readonly onTabChange: (tab: ActivityTab) => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <Panel
      flush
      id={anchorId}
      aria-label={t`Activity`}
      data-testid="deployment-activity"
      className="scroll-mt-16"
    >
      <Tabs
        value={tab}
        onValueChange={(value) => isActivityTab(value) && onTabChange(value)}
        className="gap-0"
      >
        <TabsList variant="trade" className="px-4">
          <TabsTrigger value="trades" data-testid="deployment-tab-trades">
            {tradeCount === null
              ? t({ message: "Trades", context: "trade-list" })
              : i18n._(msg({ message: `Trades (${ph({ count: tradeCount })})` }))}
          </TabsTrigger>
          <TabsTrigger value="fills" data-testid="deployment-tab-fills">
            {deployment.mode === "live" ? t`Fills on Hyperliquid` : t`Fills`}
          </TabsTrigger>
          <TabsTrigger value="events" data-testid="deployment-tab-events">
            {t`Events`}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="trades">
          <TradeList session={session} deployment={deployment} />
        </TabsContent>
        <TabsContent value="fills">
          <FillList session={session} deployment={deployment} />
        </TabsContent>
        <TabsContent value="events">
          <EventList
            deployment={deployment}
            events={events}
            engineUpgrades={engineUpgrades}
            versionLabel={versionLabel}
            ruleName={ruleName}
          />
        </TabsContent>
      </Tabs>
    </Panel>
  );
}
