// 策略详情（SIGLA-1883，钉稿 `mobile-strategy` @1794276884-2826；2026-11-18 策略 UI 评审试点改版）——overlay `/strategy?id=`，策略
// 列表的行进入。版式：名字 →「Created by <Bot>」+ Edit with AI（模板建的写 From template）→ Running performance（首块）→ How it
// trades（一两行白话规则 + 参数现值，全文进 ⓘ）→ 最新回测 → 版本（谁存的）；分组标题用 kit SectionTitle（句首大写），ⓘ 只留
// Running performance 与 How it trades 两个。普通用户不读代码：页面不展示代码，右上角 ⋯ → View code 拉起代码 sheet（`CodeSheet`，
// 只读，可改，保存即新版本）。说明一律收进 ⓘ（InfoSheet），滚动区不显示滚动条。
// 「Edit with AI」（原 Open chat 与动作区的 Edit with AI 合一，落点相同）回到创建它的那个 Bot、预填一句带策略名的草稿；Bot 侧的
// 「策略附件」还没有（要 Bot 加附件种类，待与 0xzio 对齐）。
// 底栏一主一次：次 = Run backtest；主按生命周期——模拟在跑且实盘开放 = Go live（进开实盘流程，SIGLA-2053，只在手机上），否则 =
// Paper trade（拉起启动模拟部署 sheet，SIGLA-1884，启动后进部署页）。另一个部署动作进 ⋯；实盘入口随服务端实盘开关显隐（M2 开放前
// 藏着，spec §11.9）。
import { ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots, type BotView } from "@sigla/bot";
import { formatDate, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useBacktestDetails,
  useBacktestHistory,
  useStrategy,
  useStrategyQuota,
  useStrategyTemplates,
  useStrategyVersion,
  type StrategyDetail,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { runTally } from "@sigla/strategy/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Button, Header, LoadingPanel, Screen, StatePanel, useSheetWith } from "../../../ui";
import { BotAvatar } from "../../bot/BotAvatar";
import { useBotOwnerSession } from "../../bot/useBotOwnerSession";
import { DetailRunningPerformance } from "../DetailRunningPerformance";
import { HowItTrades, LatestBacktestCard, VersionList } from "../DetailSections";
import { StartDeploymentSheet, type StartExit, type StartSubject } from "../StartDeploymentSheet";
import {
  InfoButton,
  SectionHeader,
  StrategyInfoSheet,
  type StrategyInfoTopic,
} from "../StrategyInfo";
import { CodeSheet, type CodeSheetExit, type CodeSheetSubject } from "./CodeSheet";
import {
  DetailActionBar,
  StrategyMoreMenu,
  type DetailPrimary,
  type MoreAction,
} from "./DetailActions";
import { moreMenuActions } from "./moreMenuActions";
import { RenameStrategySheet, type RenameStrategySubject } from "./RenameStrategySheet";
import { RunBacktestSheet, type RunBacktestSubject } from "./RunBacktestSheet";
import { useDeleteStrategyConfirm } from "./useDeleteStrategyConfirm";

/** 权益曲线喂图前降到至多这么多点（只要形状）。 */
const CURVE_POINTS = 120;

function sampled<T>(points: readonly T[]): readonly T[] {
  if (points.length <= CURVE_POINTS) return points;
  const step = (points.length - 1) / (CURVE_POINTS - 1);
  return Array.from(
    { length: CURVE_POINTS },
    (_, slot) => points[Math.round(slot * step)] ?? points[0],
  );
}

export function StrategyDetailScreen() {
  const { t } = useLingui();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  return (
    <Screen surface="grouped" underHeader testID="strategy-detail-screen">
      {session === undefined ? (
        <>
          <Header title="" border={false} />
          <LoadingPanel />
        </>
      ) : session === null ? (
        <>
          <Header title="" border={false} />
          <StatePanel
            testID="strategy-detail-guest"
            fill
            tone="neutral"
            message={t`Log in to see this strategy.`}
          />
        </>
      ) : (
        <DetailBody session={session} scriptId={id ?? ""} demand={demand} />
      )}
    </Screen>
  );
}

function CreatedBy({
  detail,
  bots,
  templateName,
  onEditWithAi,
}: {
  readonly detail: StrategyDetail;
  readonly bots: ReadonlyMap<string, BotView>;
  readonly templateName: string | null;
  /** 回到创建它的那段对话（Bot 已删 / 没有 Bot 时去 Bot 首页）。 */
  readonly onEditWithAi: () => void;
}) {
  const { t, i18n } = useLingui();
  const first = detail.versions.find((version) => version.number === 1);
  const since = first === undefined ? "" : formatDate(first.createdAt, i18n.locale);
  const bot = detail.bot === null ? undefined : bots.get(detail.bot.botId);
  const name = bot?.name ?? t`a deleted bot`;
  return (
    <View className="min-h-[32px] flex-row items-center gap-[8px]" testID="strategy-created-by">
      {bot === undefined ? null : <BotAvatar avatar={bot.avatar} size={26} />}
      <View className="min-w-0 flex-1">
        {detail.bot !== null ? (
          <>
            <Text numberOfLines={1} className="text-label font-semibold text-foreground">
              {i18n._(msg({ message: `Created by ${ph({ name })}` }))}
            </Text>
            <Text className="text-label text-text-3">
              {i18n._(msg({ message: `${ph({ date: since })} · in your conversation` }))}
            </Text>
          </>
        ) : templateName !== null ? (
          <Text numberOfLines={1} className="text-label text-text-3">
            {i18n._(
              msg({
                message: `From template · ${ph({ name: templateName })} · ${ph({ date: since })}`,
              }),
            )}
          </Text>
        ) : null}
      </View>
      <Button
        variant="secondary"
        size="small"
        leftIcon="sparkles-outline"
        accessibilityLabel={
          bot === undefined
            ? t`Edit with AI`
            : i18n._(
                msg({
                  message: `Edit with AI in the ${ph({ name })} conversation that created this strategy`,
                }),
              )
        }
        onPress={onEditWithAi}
        testID="strategy-edit-with-ai"
      >
        {t`Edit with AI`}
      </Button>
    </View>
  );
}

function DetailBody({
  session,
  scriptId,
  demand,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
  readonly demand: MarketDataDemand;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const strategy = useStrategy(session, scriptId, demand);
  const bots = useBots(session, demand);
  const templates = useStrategyTemplates(session, demand);
  const history = useBacktestHistory(session, scriptId, {}, demand);
  const latestBacktest = history.data?.pages[0]?.items[0] ?? null;
  const details = useBacktestDetails(
    session,
    latestBacktest?.outcome.status === "completed" ? latestBacktest.id : "",
    demand,
  );
  const latestVersion = strategy.data?.versions.at(-1) ?? null;
  const source = useStrategyVersion(session, latestVersion?.id ?? "", demand);
  const info = useSheetWith<StrategyInfoTopic>();
  const runSheet = useSheetWith<RunBacktestSubject, string>();
  const codeSheet = useSheetWith<CodeSheetSubject, CodeSheetExit>();
  const startSheet = useSheetWith<StartSubject, StartExit>();
  const renameSheet = useSheetWith<RenameStrategySubject>();
  const confirmDelete = useDeleteStrategyConfirm(session);
  const quota = useStrategyQuota(session, demand);
  const botsById = new Map<string, BotView>((bots.data ?? []).map((bot) => [bot.botId, bot]));

  if (strategy.data === undefined) {
    return (
      <>
        <Header title="" border={false} />
        {strategy.isError ? (
          <StatePanel
            testID="strategy-detail-error"
            fill
            tone="short"
            message={t`Couldn’t load this strategy. Check your connection and try again.`}
            onRetry={() => void strategy.refetch()}
          />
        ) : (
          <LoadingPanel />
        )}
      </>
    );
  }
  const detail = strategy.data;
  const { script } = detail;
  const firstOrigin = detail.versions.find((version) => version.number === 1)?.origin;
  const templateName =
    firstOrigin?.kind === "official_template"
      ? (templates.data?.find((template) => template.id === firstOrigin.templateId)?.name ??
        firstOrigin.templateId)
      : null;
  const tally = runTally(detail.deploymentRuns);
  const openInfo = (topic: StrategyInfoTopic) => () => void info.present(topic);
  const openReport = (backtestId: string) =>
    router.push({ pathname: "/strategy-backtest", params: { id: backtestId, name: script.name } });
  const runBacktest = () => {
    if (latestVersion === null) return;
    void runSheet
      .present({
        scriptName: script.name,
        version: latestVersion,
        lastConfig: latestBacktest?.config ?? detail.runConfigs.at(-1)?.config ?? null,
      })
      .then((outcome) => {
        // 跑完在原生关闭完成后进报告
        if (outcome.status === "confirmed") openReport(outcome.value);
      });
  };
  const openBotChat = (draft: string) => {
    if (detail.bot !== null && botsById.has(detail.bot.botId)) {
      router.push({ pathname: "/bot-chat", params: { bot: detail.bot.botId, draft } });
    } else {
      router.navigate("/bot");
    }
  };
  // 照最近一次回测用的运行配置开（回测记录自带运行配置 id 与快照，不等策略详情刷新）；没回测过就取最新存的那份。模拟、实盘同一份
  const runConfig =
    latestBacktest === null
      ? (detail.runConfigs.at(-1) ?? null)
      : { id: latestBacktest.runConfigId, config: latestBacktest.config };
  const paperTrade = () => {
    if (latestVersion === null) return;
    void startSheet
      .present({ scriptName: script.name, version: latestVersion, latest: true, runConfig })
      .then((outcome) => {
        // 原生关闭完成后再跳：启动了进部署页；名额满了去策略列表停掉一个
        if (outcome.status !== "confirmed") return;
        if (outcome.value.kind === "started") {
          router.push({
            pathname: "/strategy-deployment",
            params: { id: outcome.value.deploymentId },
          });
        } else {
          router.navigate("/strategies");
        }
      });
  };
  // 开实盘（SIGLA-2053，只在手机上）：服务端实盘开关打开才露这个入口（M2 开放前藏着，spec §11.9）
  const goLive = () => {
    if (latestVersion === null || runConfig === null) return;
    router.push({
      pathname: "/strategy-live-start",
      params: { version: latestVersion.id, runConfig: runConfig.id },
    });
  };
  const editWithAi = () =>
    openBotChat(
      i18n._(msg({ message: `Let’s improve my strategy “${ph({ name: script.name })}”: ` })),
    );
  const viewCode = () => {
    if (latestVersion === null || source.data === undefined) return;
    void codeSheet
      .present({
        scriptId: script.id,
        version: latestVersion,
        source: source.data.source,
        rulesBased: source.data.definition !== undefined,
      })
      .then((outcome) => {
        // 校验不过、去找 AI 改：原生关闭完成后再进对话
        if (outcome.status === "confirmed" && outcome.value === "fix-with-ai") {
          openBotChat(
            i18n._(
              msg({ message: `Fix the issues in my strategy “${ph({ name: script.name })}”: ` }),
            ),
          );
        }
      });
  };

  // 底栏按生命周期给一个主按钮（2026-11-18 策略 UI 评审；2026-11-23 策略稿裁决 #7 与 v68）：还没回测过 = Run backtest（次按钮
  // Paper trade 置灰）；实盘已在跑 = View live deployment（再点 Go live 必被检查步拦下）；模拟在跑且实盘开放 = Go live；否则
  // Paper trade。后三种次按钮恒为 Run backtest。另一个部署动作与 View code 收进右上角 ⋯
  const liveEnabled = quota.data?.liveEnabled === true;
  const liveRun =
    detail.deploymentRuns.find(
      ({ deployment }) => deployment.mode === "live" && deployment.status !== "stopped",
    ) ?? null;
  const neverBacktested = history.data !== undefined && latestBacktest === null;
  const primary: DetailPrimary = neverBacktested
    ? "run-backtest"
    : liveRun !== null
      ? "view-live"
      : liveEnabled && tally.paper
        ? "go-live"
        : "paper-trade";
  const viewLive = () => {
    if (liveRun === null) return;
    router.push({ pathname: "/strategy-deployment", params: { id: liveRun.deployment.id } });
  };
  const menuActions = moreMenuActions(i18n, {
    primary,
    hasVersion: latestVersion !== null,
    hasSource: latestVersion !== null && source.data !== undefined,
    canGoLive: liveEnabled && latestVersion !== null && runConfig !== null,
  });
  const onMenuAction = (key: MoreAction) => {
    if (key === "paper-trade") paperTrade();
    else if (key === "go-live") goLive();
    else if (key === "rename")
      void renameSheet.present({ scriptId: script.id, initialName: script.name });
    else if (key === "delete")
      confirmDelete({
        scriptId: script.id,
        name: script.name,
        hasActiveDeployments: tally.active > 0,
      });
    else viewCode();
  };

  const latestBacktestSection =
    latestBacktest === null ? null : (
      <View>
        <SectionHeader title={t`Latest backtest`} />
        <LatestBacktestCard
          record={latestBacktest}
          versionNumber={
            detail.versions.find((version) => version.id === latestBacktest.versionId)?.number ??
            null
          }
          onPress={() => openReport(latestBacktest.id)}
          curve={
            details.data === undefined
              ? null
              : sampled(details.data.equityCurve).map((point) => point.equity)
          }
        />
      </View>
    );

  return (
    <>
      <Header
        title=""
        border={false}
        right={
          menuActions.length === 0 ? undefined : (
            <StrategyMoreMenu actions={menuActions} onAction={onMenuAction} />
          )
        }
      />
      <ScrollView
        testID="strategy-detail-scroll"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="px-gutter pb-10 pt-[4px]"
      >
        <View className="gap-[10px]">
          <Text className="text-display font-bold text-foreground">{script.name}</Text>
          <CreatedBy
            detail={detail}
            bots={botsById}
            templateName={templateName}
            onEditWithAi={editWithAi}
          />
        </View>

        <View>
          <SectionHeader
            title={t`Running performance`}
            info={
              <InfoButton
                label={t`About running performance`}
                onPress={openInfo({
                  title: t`Running performance`,
                  description: t`USDC after fees and funding, across running and paused deployments. Paper is simulated money, so it’s never added to live. Stopped deployments stay in the list.`,
                })}
              />
            }
            trailing={
              tally.active > 0 ? (
                <Text className="text-label text-text-3">
                  {i18n._(msg({ message: `${ph({ count: tally.active })} running` }))}
                </Text>
              ) : undefined
            }
          />
          <DetailRunningPerformance detail={detail} />
        </View>

        {/* 2026-11-23 策略稿裁决 #4：没有在跑的部署时，最新回测排在 How it trades 前面（先看结果再看规则） */}
        {tally.active === 0 ? latestBacktestSection : null}
        {latestVersion === null ? null : (
          <HowItTrades
            name={script.name}
            description={script.description}
            params={latestVersion.params}
            used={
              latestBacktest?.versionId === latestVersion.id ? latestBacktest.config.params : null
            }
            openInfo={openInfo}
          />
        )}

        {tally.active === 0 ? null : latestBacktestSection}

        <View>
          <SectionHeader title={t`Versions`} />
          <VersionList versions={detail.versions} runs={detail.deploymentRuns} bots={botsById} />
        </View>
      </ScrollView>
      <DetailActionBar
        primary={primary}
        hasVersion={latestVersion !== null}
        hasRunConfig={runConfig !== null}
        onRunBacktest={runBacktest}
        onPaperTrade={paperTrade}
        onGoLive={goLive}
        onViewLive={viewLive}
      />
      <StrategyInfoSheet sheet={info} />
      <RunBacktestSheet sheet={runSheet} session={session} demand={demand} />
      <CodeSheet sheet={codeSheet} session={session} />
      <StartDeploymentSheet sheet={startSheet} session={session} demand={demand} />
      <RenameStrategySheet sheet={renameSheet} session={session} />
    </>
  );
}
