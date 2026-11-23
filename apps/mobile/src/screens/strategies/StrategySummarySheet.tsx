// 策略摘要弹层（SIGLA-2189，稿 `mobile-bot-chat-sheet-strategy`）：在对话里点回测卡主体弹出，不离开对话。2026-11-18 策略 UI 评审第 4 批：
// 出处一行（Created by <Bot> · 建于何时，最多两段）+「策略归你」一行小字（不挂 ⓘ）· 运行表现（同策略页按模式合计 ModeTotals，只列有数据的
// 模式；刚启动 / 暂停的另起一行小字；没在跑写 Not running + 一句下一步）· 最新回测（4 个数，点进完整报告）· Open strategy 进策略页。
// 完整的版本、代码、部署管理都在策略页，这里只给够「要不要继续」的信息。
// 由对话屏的策略卡宿主持有（ADR-0233）；body 挂上才拉数据，结局交回宿主在原生关闭完成后导航。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useBots, type BotView } from "@sigla/bot";
import { formatDateTime, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useBacktestHistory,
  useStrategy,
  type StrategyOwnerSession,
  type StrategySummaryRun,
} from "@sigla/strategy";
import { PAUSE_REASON, strategySummaryOf } from "@sigla/strategy/shell";

import {
  Button,
  Card,
  LoadingPanel,
  Sheet,
  SheetHeader,
  SheetScrollView,
  StatePanel,
  type SubjectSheet,
} from "../../ui";
import { BotAvatar } from "../bot/BotAvatar";
import { ModeTotals } from "./DetailRunningPerformance";
import { LatestBacktestCard } from "./DetailSections";
import { SectionHeader } from "./StrategyInfo";

export interface StrategySummarySubject {
  readonly scriptId: string;
  readonly scriptName: string;
}

/** 结局：进最新回测的报告 / 进策略页。 */
export type StrategySummaryExit =
  { readonly kind: "report"; readonly backtestId: string } | { readonly kind: "strategy" };

export function StrategySummarySheet({
  sheet,
  session,
  botId,
  demand,
}: {
  readonly sheet: SubjectSheet<StrategySummarySubject, StrategySummaryExit>;
  readonly session: StrategyOwnerSession;
  /** 对话屏的 Bot（判断是不是这段对话建的）。 */
  readonly botId: string;
  readonly demand: MarketDataDemand;
}) {
  return (
    <Sheet controller={sheet.controller} size="large" testID="strategy-summary-native-sheet">
      {sheet.subject !== null && (
        <StrategySummaryBody
          subject={sheet.subject}
          session={session}
          botId={botId}
          demand={demand}
          onExit={(exit) => sheet.controller.confirm(exit)}
        />
      )}
    </Sheet>
  );
}

/**
 * 刚启动还没收过一根 / 暂停中的部署各一句小字（合计看不出这两种状态）；正常在跑的不写。写在对应模式那块合计的数字下（稿
 * `mobile-bot-chat-sheet-strategy` runs=paper），所以不再带模式前缀。
 */
function useRunNote(): (
  item: StrategySummaryRun,
) => { mode: "live" | "paper"; text: string } | null {
  const { t, i18n } = useLingui();
  return ({ run, awaitingFirstClose }) => {
    const { deployment } = run;
    const { mode } = deployment;
    if (deployment.status === "paused")
      return {
        mode,
        text:
          deployment.pauseReason === null
            ? t`Paused`
            : i18n._(
                msg({
                  message: `Paused · ${ph({ reason: i18n._(PAUSE_REASON[deployment.pauseReason]) })}`,
                }),
              ),
      };
    if (awaitingFirstClose)
      return {
        mode,
        text: i18n._(
          msg({
            message: `Trades from the next ${ph({ interval: deployment.config.interval })} close.`,
          }),
        ),
      };
    return null;
  };
}

/**
 * 出处一行：「Created by <Bot> · 建于何时」+ 一行小字「策略归你」。Bot 已删写「a deleted bot」；Bot 列表还没到或没有 Bot 出处
 *（`creator` 为 undefined）只写建于何时，免得把「还在加载」说成「已删」。
 */
function CreatedByRow({
  creator,
  createdAt,
}: {
  /** 建它的 Bot；null = 已删；undefined = Bot 列表还没到或没有 Bot 出处。 */
  readonly creator: BotView | null | undefined;
  readonly createdAt: number;
}) {
  const { t, i18n } = useLingui();
  const when = formatDateTime(createdAt, i18n.locale);
  return (
    <View className="flex-row items-center gap-[8px]">
      {creator === null || creator === undefined ? null : (
        <BotAvatar avatar={creator.avatar} size={26} />
      )}
      <View className="min-w-0 flex-1 gap-[1px]">
        <Text className="text-body text-foreground" numberOfLines={1}>
          {creator === undefined ? (
            <Text className="text-text-3">
              {i18n._(msg({ message: `Created ${ph({ when })}` }))}
            </Text>
          ) : (
            <>
              <Text className="font-semibold">
                {creator === null
                  ? t`Created by a deleted bot`
                  : i18n._(msg({ message: `Created by ${ph({ name: creator.name })}` }))}
              </Text>
              <Text className="text-text-3">{` · ${when}`}</Text>
            </>
          )}
        </Text>
        {creator === null || creator === undefined ? null : (
          <Text className="text-label text-text-3">
            {i18n._(
              msg({ message: `It’s yours, even if you delete ${ph({ name: creator.name })}.` }),
            )}
          </Text>
        )}
      </View>
    </View>
  );
}

export function StrategySummaryBody({
  subject,
  session,
  botId,
  demand,
  onExit,
}: {
  readonly subject: StrategySummarySubject;
  readonly session: StrategyOwnerSession;
  readonly botId: string;
  readonly demand: MarketDataDemand;
  readonly onExit: (exit: StrategySummaryExit) => void;
}) {
  const { t } = useLingui();
  const strategy = useStrategy(session, subject.scriptId, demand);
  const history = useBacktestHistory(session, subject.scriptId, {}, demand);
  const bots = useBots(session, demand);
  const runNote = useRunNote();
  const [openedAt] = useState(() => Date.now());
  const latest = history.data?.pages[0]?.items[0] ?? null;
  const summary = strategySummaryOf(strategy.data, latest, { botId, now: openedAt });

  if (strategy.data === undefined || summary === null) {
    return (
      <View className="flex-1">
        <SheetHeader title={subject.scriptName} />
        {strategy.isError ? (
          <StatePanel
            testID="strategy-summary-error"
            tone="short"
            message={t`Couldn’t load this strategy. Check your connection and try again.`}
            onRetry={() => void strategy.refetch()}
          />
        ) : (
          <LoadingPanel />
        )}
      </View>
    );
  }

  const detail = strategy.data;
  const { createdBy } = summary;
  const { performance } = detail;
  const notes = summary.activeRuns.map(runNote);
  const notesOf = (mode: "live" | "paper") =>
    notes.flatMap((note) => (note !== null && note.mode === mode ? [note.text] : []));
  const creator =
    createdBy === null || bots.data === undefined
      ? undefined
      : (bots.data.find((bot) => bot.botId === createdBy.botId) ?? null);

  return (
    <View className="flex-1">
      <SheetHeader title={detail.script.name} />
      <SheetScrollView
        contentContainerClassName="gap-[16px] px-gutter pb-10 pt-[8px]"
        showsVerticalScrollIndicator={false}
      >
        <CreatedByRow creator={creator} createdAt={detail.script.createdAt} />
        <View>
          <SectionHeader title={t`Running performance`} />
          <Card pad="none" className="overflow-hidden" testID="strategy-summary-runs">
            {summary.activeRuns.length === 0 ? (
              <View className="gap-[4px] p-[14px]">
                <Text className="text-body font-semibold text-text-3">{t`Not running`}</Text>
                <Text className="text-label text-muted-foreground">{t`Confirm paper trading in the chat to start.`}</Text>
              </View>
            ) : (
              <>
                {performance.live === null ? null : (
                  <ModeTotals
                    mode="live"
                    totals={performance.live}
                    divider={performance.paper !== null}
                    notes={notesOf("live")}
                  />
                )}
                {performance.paper === null ? null : (
                  <ModeTotals
                    mode="paper"
                    totals={performance.paper}
                    divider={false}
                    notes={notesOf("paper")}
                  />
                )}
              </>
            )}
          </Card>
        </View>
        {latest === null ? null : (
          <View>
            <SectionHeader title={t`Latest backtest`} />
            <LatestBacktestCard
              record={latest}
              versionNumber={summary.latestBacktestVersion}
              curve={null}
              onPress={() => onExit({ kind: "report", backtestId: latest.id })}
            />
          </View>
        )}
        <Button variant="primary" size="large" full onPress={() => onExit({ kind: "strategy" })}>
          {t`Open strategy`}
        </Button>
      </SheetScrollView>
    </View>
  );
}
