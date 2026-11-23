// 部署页底部的分段（SIGLA-1884，稿 `mobile-deployment`；2026-11-18 策略 UI 评审第 1 批）：Trades（平掉的交易，净盈亏扣费与资金费）·
// Fills（成交，ⓘ 换成段首一行小字）· Events（暂停 / 恢复 / 换版本 / 出错 / 跳单 / 部分成交 / 仓位偏差 / 引擎更新等；原 Engine 段并进来）。
// Trades 与 Fills 按种类翻页拉；Events 取部署详情里最近 100 条，再按时间插进详情里的全部引擎更新。只挂当前那一段的读。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  formatDateTime,
  formatOfficialQuote,
  withThousands,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  useDeploymentEvents,
  type Deployment,
  type DeploymentEvent,
  type StrategyOwnerSession,
} from "@sigla/strategy";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Card, Icon, LoadingPanel, Segmented, Tag, toneClass } from "../../../ui";
import { signedQuote, toneOf } from "../strategyFormat";
import { eventRow } from "./deploymentEventRows";
import { FillRow } from "./FillRow";

type Tab = "trades" | "fills" | "events";

const TRADE_KINDS = ["trade"] as const;
const FILL_KINDS = ["fill"] as const;

export function DeploymentActivity({
  session,
  deployment,
  events,
  engineUpgrades,
  versionLabel,
  ruleName,
  demand,
}: {
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
  readonly events: readonly DeploymentEvent[];
  readonly engineUpgrades: readonly DeploymentEvent[];
  readonly versionLabel: (versionId: string) => string;
  readonly ruleName: (ruleId: string) => string | null;
  readonly demand: MarketDataDemand;
}) {
  const { t } = useLingui();
  const [tab, setTab] = useState<Tab>("trades");
  return (
    <View className="mt-[24px] gap-[10px]">
      <Segmented
        options={[
          { value: "trades", label: t({ message: "Trades", context: "trade-list" }) },
          { value: "fills", label: t`Fills` },
          { value: "events", label: t`Events` },
        ]}
        value={tab}
        onChange={setTab}
        testID="deployment-activity-tabs"
      />
      {
        {
          trades: <TradeList session={session} deployment={deployment} demand={demand} />,
          fills: <FillList session={session} deployment={deployment} demand={demand} />,
          events: (
            <EventList
              events={events}
              engineUpgrades={engineUpgrades}
              versionLabel={versionLabel}
              ruleName={ruleName}
            />
          ),
        }[tab]
      }
    </View>
  );
}

function MoreButton({
  onPress,
  loading,
}: {
  readonly onPress: () => void;
  readonly loading: boolean;
}) {
  const { t } = useLingui();
  return (
    <View className="px-[14px] pb-[12px] pt-[4px]">
      <Button variant="secondary" size="small" full loading={loading} onPress={onPress}>
        {t`Show more`}
      </Button>
    </View>
  );
}

function Empty({ text }: { readonly text: string }) {
  return (
    <Text className="px-[14px] py-[16px] text-center text-body text-muted-foreground">{text}</Text>
  );
}

function TradeList({
  session,
  deployment,
  demand,
}: {
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
  readonly demand: MarketDataDemand;
}) {
  const { t, i18n } = useLingui();
  const query = useDeploymentEvents(session, deployment.id, { kind: TRADE_KINDS }, demand);
  const trades = (query.data?.pages ?? []).flatMap((page) =>
    page.items.flatMap((event) =>
      event.kind === "trade" ? [{ seq: event.seq, trade: event.trade }] : [],
    ),
  );
  if (query.data === undefined)
    return (
      <Card pad="none">
        <LoadingPanel />
      </Card>
    );
  return (
    <Card pad="none" className="overflow-hidden" testID="deployment-trades">
      {trades.length === 0 ? <Empty text={t`No closed trades yet.`} /> : null}
      {trades.map(({ seq, trade }, index) => (
        <View
          key={seq}
          className={`gap-[3px] px-[14px] py-[10px] ${index < trades.length - 1 ? "border-b border-hair" : ""}`}
        >
          <View className="flex-row items-center gap-[6px]">
            <Tag tone={trade.direction === "long" ? "up" : "down"}>
              {trade.direction === "long" ? t`Long` : t`Short`}
            </Tag>
            <Text className="flex-1 font-mono text-label text-muted-foreground">
              {`${withThousands(trade.size)} ${deployment.config.coin}`}
            </Text>
            <Text className={`font-mono-semibold text-body ${toneClass(toneOf(trade.netPnl))}`}>
              {signedQuote(trade.netPnl)}
            </Text>
          </View>
          <View className="flex-row justify-between gap-[8px]">
            <Text className="font-mono text-label text-muted-foreground">
              {`${formatOfficialQuote(trade.entryPrice)} → ${formatOfficialQuote(trade.exitPrice)}`}
            </Text>
            <Text className="text-label text-text-3">
              {formatDateTime(trade.exitTime, i18n.locale)}
            </Text>
          </View>
          <Text className="text-label text-text-3">
            {i18n._(
              msg({
                message: `Fees ${ph({ hl: formatOfficialQuote(trade.hlFee) })} HL · ${ph({ builder: formatOfficialQuote(trade.builderFee) })} Builder · Funding ${ph({ funding: signedQuote(trade.funding) })}`,
              }),
            )}
          </Text>
        </View>
      ))}
      {query.hasNextPage ? (
        <MoreButton onPress={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} />
      ) : null}
    </Card>
  );
}

function FillList({
  session,
  deployment,
  demand,
}: {
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
  readonly demand: MarketDataDemand;
}) {
  const { t } = useLingui();
  const live = deployment.mode === "live";
  const query = useDeploymentEvents(session, deployment.id, { kind: FILL_KINDS }, demand);
  const fills = (query.data?.pages ?? []).flatMap((page) =>
    page.items.flatMap((event) =>
      event.kind === "fill"
        ? [{ seq: event.seq, fill: event.fill, settlement: event.settlement }]
        : [],
    ),
  );
  if (query.data === undefined)
    return (
      <Card pad="none">
        <LoadingPanel />
      </Card>
    );
  return (
    <View className="gap-[8px]">
      <Text className="px-1 text-label text-text-3">
        {live
          ? t`Fills on Hyperliquid · Est. fees update once settled`
          : t`Simulated fills · next candle’s open plus slippage`}
      </Text>
      <Card pad="none" className="overflow-hidden" testID="deployment-fills">
        {fills.length === 0 ? <Empty text={t`No fills yet.`} /> : null}
        {fills.map(({ seq, fill, settlement }, index) => (
          <FillRow
            key={seq}
            fill={fill}
            settlement={settlement}
            coin={deployment.config.coin}
            last={index === fills.length - 1}
          />
        ))}
        {query.hasNextPage ? (
          <MoreButton
            onPress={() => void query.fetchNextPage()}
            loading={query.isFetchingNextPage}
          />
        ) : null}
      </Card>
    </View>
  );
}

function EventList({
  events,
  engineUpgrades,
  versionLabel,
  ruleName,
}: {
  /** 最近的事件，新的在前。 */
  readonly events: readonly DeploymentEvent[];
  /** 全部引擎更新（不论新旧）。 */
  readonly engineUpgrades: readonly DeploymentEvent[];
  readonly versionLabel: (versionId: string) => string;
  readonly ruleName: (ruleId: string) => string | null;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  // 最近事件里可能已带着引擎更新：先剔掉，再把全部引擎更新按时间插回去（新的在前；sort 稳定，同一时刻保持原序）
  const merged = [
    ...events.filter((event) => event.kind !== "engine_upgraded"),
    ...engineUpgrades,
  ].sort((a, b) => b.time - a.time);
  const rows = merged.flatMap((event) => {
    const row = eventRow(i18n, event, versionLabel, ruleName);
    return row === null ? [] : [{ row, time: event.time }];
  });
  return (
    <Card pad="none" className="overflow-hidden" testID="deployment-events">
      {rows.length === 0 ? <Empty text={t`Nothing has happened yet.`} /> : null}
      {rows.map(({ row, time }, index) => (
        <View
          // 事件只增不改，按位置 + 时间即可区分
          key={`${time}-${index}`}
          className={`flex-row gap-[10px] px-[14px] py-[10px] ${index < rows.length - 1 ? "border-b border-hair" : ""}`}
        >
          <View className="pt-[1px]">
            <Icon name={row.icon} size={15} color={colors[row.color]} />
          </View>
          <View className="min-w-0 flex-1 gap-[2px]">
            <View className="flex-row justify-between gap-[8px]">
              <Text className="shrink text-body font-semibold text-foreground">{row.title}</Text>
              <Text className="text-label text-text-3">{formatDateTime(time, i18n.locale)}</Text>
            </View>
            {row.text === null || row.text === "" ? null : (
              <Text className="text-label text-muted-foreground">{row.text}</Text>
            )}
          </View>
        </View>
      ))}
    </Card>
  );
}
