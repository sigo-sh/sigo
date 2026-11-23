// 策略列表（SIGLA-1883，钉稿 `mobile-strategies`；2026-11-18 策略 UI 评审第 1 批）——overlay `/strategies`，Bot 首页顶部「Strategies」行进入。
// 策略脚本归所有者、不属于任何 Bot（ADR-0224），但新建只走 Bot（AI 写）或官方模板：屏底主按钮回 Bot。
// 版式：Running performance（按模式各一行，真钱与模拟资金不相加，只列有数据的模式；配额降成卡下一行小字，用满变 warning）→ 休眠横幅 →
// My strategies（All / Running 一个分段；从 Bot 资料页 See all 进来才出 Bot chip，点它回到全部）→ Templates。分组标题用 kit SectionTitle，
// ⓘ 只留「Live 与 Paper」「模板」两个；滚动区不显示滚动条。
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots, type BotView } from "@sigla/bot";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import {
  useCreateStrategy,
  useResumeDormantDeployments,
  useSaveStrategyVersion,
  useStrategies,
  useStrategyQuota,
  useStrategyTemplates,
  type BotFilter,
  type OfficialTemplateListing,
  type QuotaUsage,
  type RunFilter,
  type StrategyListSummary,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import {
  dormantPausedCount,
  pickableTemplates,
  strategyListFilterView,
} from "@sigla/strategy/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useAccountGate } from "../../../platform/trading-write-intent/accountGate";
import {
  BottomActionBar,
  Button,
  Callout,
  Card,
  Chip,
  EmptyState,
  FieldError,
  Header,
  LoadingPanel,
  Screen,
  Segmented,
  StatePanel,
  useSheetWith,
} from "../../../ui";
import { useBotOwnerSession } from "../../bot/useBotOwnerSession";
import { ModeTotals } from "../DetailRunningPerformance";
import {
  InfoButton,
  SectionHeader,
  StrategyInfoSheet,
  type StrategyInfoTopic,
} from "../StrategyInfo";
import { StrategyListRow } from "../StrategyListRow";
import { strategyRow } from "../strategyRows";
import { ObservationsEntry } from "./ObservationsEntry";

export function StrategiesScreen() {
  const { t } = useLingui();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const { requestLogin } = useAccountGate();
  return (
    <Screen surface="grouped" underHeader testID="strategies-screen">
      <Header title={t`Strategies`} border={false} />
      {session === undefined ? (
        <LoadingPanel />
      ) : session === null ? (
        <EmptyState
          testID="strategies-guest"
          icon="trending-up-outline"
          title={t`Let a script trade for you`}
          text={t`Log in to see your strategies.`}
          action={{ label: t`Log in`, onPress: () => void requestLogin() }}
        />
      ) : (
        <StrategiesBody session={session} demand={demand} />
      )}
    </Screen>
  );
}

/** 顶部汇总：按模式各一行（只列有数据的模式），卡下一行配额（活跃部署用满变 warning）。 */
function RunningSummary({
  summary,
  quota,
  onInfo,
}: {
  readonly summary: StrategyListSummary;
  readonly quota: QuotaUsage | undefined;
  readonly onInfo: () => void;
}) {
  const { t, i18n } = useLingui();
  const slots = quota?.deployments;
  return (
    <View testID="strategies-summary">
      <SectionHeader
        title={t`Running performance`}
        info={<InfoButton label={t`About live and paper PnL`} onPress={onInfo} />}
      />
      <Card pad="none" className="overflow-hidden">
        {summary.live === null && summary.paper === null ? (
          <View className="gap-[4px] p-[14px]">
            <Text className="text-body font-semibold text-foreground">{t`Not running`}</Text>
            <Text className="text-label text-muted-foreground">{t`Open a strategy and start paper trading to track it here.`}</Text>
          </View>
        ) : (
          <>
            {summary.live === null ? null : (
              <ModeTotals mode="live" totals={summary.live} divider={summary.paper !== null} />
            )}
            {summary.paper === null ? null : (
              <ModeTotals mode="paper" totals={summary.paper} divider={false} />
            )}
          </>
        )}
      </Card>
      {slots === undefined ? null : (
        <Text
          testID="strategies-slots"
          className={`px-gutter pt-[7px] text-label ${slots.active >= slots.limit ? "text-warning" : "text-text-3"}`}
        >
          {i18n._(
            msg({
              message: `${ph({ active: slots.active })} of ${ph({ limit: slots.limit })} deployment slots in use`,
            }),
          )}
        </Text>
      )}
    </View>
  );
}

function DormantBanner({
  count,
  session,
}: {
  readonly count: number;
  readonly session: StrategyOwnerSession;
}) {
  const { t, i18n } = useLingui();
  const resume = useResumeDormantDeployments(session);
  return (
    <Callout
      tone="warning"
      testID="strategies-dormant"
      className="mt-[16px]"
      title={
        count === 1
          ? t`1 paper deployment paused`
          : i18n._(msg({ message: `${ph({ count })} paper deployments paused` }))
      }
      action={{
        label: t`Resume all`,
        onPress: () => resume.mutate(),
        loading: resume.isPending,
        testID: "strategies-resume-all",
      }}
    >
      {t`Paused after 30 days away. Live keeps running.`}
    </Callout>
  );
}

function TemplateCards({
  session,
  templates,
}: {
  readonly session: StrategyOwnerSession;
  readonly templates: readonly OfficialTemplateListing[];
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const create = useCreateStrategy(session);
  const save = useSaveStrategyVersion(session);
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const use = (template: OfficialTemplateListing) => {
    setPending(template.id);
    setFailed(false);
    void create
      .mutateAsync({ name: template.name, description: template.description })
      .then((script) =>
        save
          .mutateAsync({ scriptId: script.id, input: { templateId: template.id } })
          .then(() => router.push({ pathname: "/strategy", params: { id: script.id } })),
      )
      .catch(() => setFailed(true))
      .finally(() => setPending(null));
  };
  return (
    <View className="gap-[8px]">
      {pickableTemplates(templates).map((template) => (
        <Card key={template.id} pad="row" testID={`strategy-template-${template.id}`}>
          <View className="flex-row items-center gap-[12px]">
            <View className="min-w-0 flex-1 gap-[2px]">
              <Text className="text-title font-bold text-foreground">{template.name}</Text>
              <Text className="text-label text-text-3">
                <Plural value={template.params.length} one="# parameter" other="# parameters" />
              </Text>
            </View>
            <Button
              variant="secondary"
              size="regular"
              accessibilityLabel={i18n._(msg({ message: `Use ${ph({ name: template.name })}` }))}
              disabled={pending !== null}
              loading={pending === template.id}
              onPress={() => use(template)}
            >
              {t`Use`}
            </Button>
          </View>
          <Text numberOfLines={1} className="mt-[8px] text-body text-muted-foreground">
            {template.description}
          </Text>
        </Card>
      ))}
      {failed ? (
        <FieldError>{t`Couldn’t create the strategy. Please try again.`}</FieldError>
      ) : null}
    </View>
  );
}

function StrategiesBody({
  session,
  demand,
}: {
  readonly session: StrategyOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const strategies = useStrategies(session, demand);
  const quota = useStrategyQuota(session, demand);
  const templates = useStrategyTemplates(session, demand);
  const bots = useBots(session, demand);
  const info = useSheetWith<StrategyInfoTopic>();
  const [runFilter, setRunFilter] = useState<RunFilter>("all");
  // Bot 资料页的 See all 带 `bot` 进来，先按这个 Bot 筛（SIGLA-2190）；筛选 chip 只在这时出现，点它回到全部
  const { bot: botParam } = useLocalSearchParams<{ bot?: string }>();
  const [botChoice, setBotChoice] = useState<BotFilter>(
    botParam === undefined || botParam === "" ? { kind: "all" } : { kind: "bot", botId: botParam },
  );
  const botsById = new Map<string, BotView>((bots.data ?? []).map((bot) => [bot.botId, bot]));
  const listed = strategyListFilterView(strategies.data?.scripts ?? [], botChoice, runFilter);
  const dormant = dormantPausedCount(strategies.data?.scripts ?? []);
  const templateList = templates.data ?? [];
  const openInfo = (topic: StrategyInfoTopic) => () => void info.present(topic);

  const topics = {
    pnl: {
      title: t`Live and paper PnL`,
      description: t`USDC across running and paused deployments, after fees and funding. Paper is simulated money, so it’s never added to live.`,
    },
    templates: {
      title: t`Templates`,
      description: t`Written and reviewed by Sigla. Using one saves a copy as your strategy. Nothing trades until you start it.`,
    },
  } satisfies Record<string, StrategyInfoTopic>;

  if (strategies.data === undefined) {
    return strategies.isError ? (
      <StatePanel
        testID="strategies-error"
        fill
        tone="short"
        message={t`Couldn’t load your strategies. Check your connection and try again.`}
        onRetry={() => void strategies.refetch()}
      />
    ) : (
      <LoadingPanel />
    );
  }
  const { scripts, summary } = strategies.data;
  const { bot, ofBot } = listed;
  const rows = listed.visible.map(strategyRow);
  // 只有从 Bot 资料页带 `bot` 进来才会筛到某个 Bot（列表不再常驻 Bot 筛选菜单）
  const botName = bot.kind === "bot" ? (botsById.get(bot.botId)?.name ?? t`Deleted bot`) : null;
  const runOptions = [
    { value: "all" as const, label: t`All` },
    { value: "running" as const, label: t`Running` },
  ];

  return (
    <>
      <ScrollView
        testID="strategies-scroll"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="px-gutter pb-10"
      >
        {scripts.length === 0 ? (
          <EmptyState
            testID="strategies-empty"
            icon="trending-up-outline"
            title={t`No strategies yet`}
            text={t`Ask a bot to write one, or start from a template.`}
          />
        ) : (
          <>
            <RunningSummary summary={summary} quota={quota.data} onInfo={openInfo(topics.pnl)} />
            {dormant > 0 ? <DormantBanner count={dormant} session={session} /> : null}
            <View>
              <SectionHeader
                title={t`My strategies`}
                trailing={
                  <Text className="text-label text-text-3">
                    {rows.length === 1
                      ? t`1 strategy`
                      : i18n._(msg({ message: `${ph({ count: rows.length })} strategies` }))}
                  </Text>
                }
              />
              <View className="gap-[10px]">
                <Segmented
                  options={runOptions}
                  value={runFilter}
                  onChange={setRunFilter}
                  testID="strategies-run-filter"
                />
                {botName === null ? null : (
                  <View className="flex-row">
                    <Chip
                      on
                      rightIcon="close"
                      onPress={() => setBotChoice({ kind: "all" })}
                      accessibilityLabel={i18n._(
                        msg({ message: `Created by ${ph({ bot: botName })}. Show all strategies` }),
                      )}
                      testID="strategies-bot-filter"
                    >
                      {i18n._(msg({ message: `Created by ${ph({ bot: botName })}` }))}
                    </Chip>
                  </View>
                )}
                <Card pad="none" className="overflow-hidden">
                  {rows.length === 0 ? (
                    <Text className="px-[14px] py-[16px] text-center text-body text-muted-foreground">
                      {ofBot.length === 0
                        ? t`No strategies from this bot yet.`
                        : t`Nothing is running. Open a strategy to start a paper deployment.`}
                    </Text>
                  ) : (
                    rows.map((row, index) => (
                      <StrategyListRow
                        key={row.id}
                        row={row}
                        bots={botsById}
                        templates={templateList}
                        divider={index < rows.length - 1}
                        onPress={() =>
                          router.push({ pathname: "/strategy", params: { id: row.id } })
                        }
                      />
                    ))
                  )}
                </Card>
              </View>
            </View>
          </>
        )}
        <ObservationsEntry session={session} demand={demand} />
        <View>
          <SectionHeader
            title={t`Templates`}
            info={<InfoButton label={t`About templates`} onPress={openInfo(topics.templates)} />}
          />
          <TemplateCards session={session} templates={templateList} />
        </View>
      </ScrollView>
      <BottomActionBar>
        <Button
          variant="primary"
          size="large"
          full
          leftIcon="sparkles-outline"
          onPress={() => router.navigate("/bot")}
          testID="strategies-new-with-bot"
        >
          {t`New with Bot`}
        </Button>
      </BottomActionBar>
      <StrategyInfoSheet sheet={info} />
    </>
  );
}
