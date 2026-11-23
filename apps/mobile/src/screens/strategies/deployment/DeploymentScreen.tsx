// 部署页（SIGLA-1884，钉稿 `mobile-deployment`；2026-11-18 策略 UI 评审第 1 批）——overlay `/strategy-deployment?id=`，策略页 Running
// performance 的部署行进入，返回回到所属策略页。模拟与实盘同一屏：页头 Paper / Live + 状态、市场一行、出处一行（谁发起，Bot 名可点进
// 对话）；暂停 / 停止横幅（一行 + ⓘ）；权益、收益、自峰值回撤对上限；权益曲线；Performance（4 个核心数 + More metrics）+ 每笔 / 每日
// 盈亏；持仓；版本 / 静音；手续费与资金费；Trades / Fills / Events（含引擎更新）；屏底一主一次：Stop（次）+ Pause / Resume（主）。
// ⓘ 只留状态与 Performance 两个。模拟部署的「Go live with this setup」随服务端实盘开关显隐（M2 开放前藏着，spec §11.9，SIGLA-2053）。
import { ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots, type BotView } from "@sigla/bot";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import {
  useDeployment,
  useDeploymentEquity,
  useDeploymentPerformance,
  useMuteDeployment,
  useStrategy,
  useStrategyQuota,
  useStrategyVersion,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { resumeGateOf, ruleNameOf } from "@sigla/strategy/shell";

import { useTradeTargetSelection } from "../../../platform/market-picker/tradeTarget";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  BottomActionBar,
  Button,
  Callout,
  Header,
  LoadingPanel,
  Screen,
  StatePanel,
  useSheetWith,
} from "../../../ui";
import { useBotOwnerSession } from "../../bot/useBotOwnerSession";
import { InfoButton, StrategyInfoSheet, type StrategyInfoTopic } from "../StrategyInfo";
import { DeploymentActivity } from "./DeploymentActivity";
import {
  CostsCard,
  DeploymentHeading,
  EquityCurveCard,
  EquityHero,
  PositionCard,
  RunInfoCard,
} from "./DeploymentSections";
import {
  LifecycleSheet,
  SwitchVersionSheet,
  type LifecycleExit,
  type LifecycleSubject,
  type SwitchSubject,
} from "./LifecycleSheets";
import { PerformanceCard } from "./PerformanceSection";
import { resumeCautionNote, statusBanner, type BannerAction } from "./statusBannerCopy";
import {
  DriftSheet,
  StopSheet,
  type DriftExit,
  type DriftSubject,
  type StopExit,
  type StopSubject,
} from "./StopSheets";

export function DeploymentScreen() {
  const { t } = useLingui();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  return (
    <Screen surface="grouped" underHeader testID="deployment-screen">
      {session === undefined ? (
        <>
          <Header title="" border={false} />
          <LoadingPanel />
        </>
      ) : session === null ? (
        <>
          <Header title="" border={false} />
          <StatePanel
            testID="deployment-guest"
            fill
            tone="neutral"
            message={t`Log in to see this deployment.`}
          />
        </>
      ) : (
        <DeploymentBody session={session} deploymentId={id ?? ""} demand={demand} />
      )}
    </Screen>
  );
}

function DeploymentBody({
  session,
  deploymentId,
  demand,
}: {
  readonly session: StrategyOwnerSession;
  readonly deploymentId: string;
  readonly demand: MarketDataDemand;
}) {
  const tradeTarget = useTradeTargetSelection();
  const { t, i18n } = useLingui();
  const router = useRouter();
  const view = useDeployment(session, deploymentId, demand);
  const equity = useDeploymentEquity(session, deploymentId, demand);
  const performance = useDeploymentPerformance(session, deploymentId, demand);
  const strategy = useStrategy(session, view.data?.deployment.scriptId ?? "", demand);
  // Events 的「Rule alert」行按当前版本的规则找规则名（2026-11-23 策略稿裁决 #11）
  const version = useStrategyVersion(session, view.data?.deployment.versionId ?? "", demand);
  const bots = useBots(session, demand);
  const mute = useMuteDeployment(session);
  const quota = useStrategyQuota(session, demand);
  const info = useSheetWith<StrategyInfoTopic>();
  const lifecycle = useSheetWith<LifecycleSubject, LifecycleExit>();
  const switchSheet = useSheetWith<SwitchSubject>();
  const stopSheet = useSheetWith<StopSubject, StopExit>();
  const driftSheet = useSheetWith<DriftSubject, DriftExit>();
  const botsById = new Map<string, BotView>((bots.data ?? []).map((bot) => [bot.botId, bot]));
  const gate = resumeGateOf(view.data?.deployment);

  if (view.data === undefined || gate === null) {
    return (
      <>
        <Header title="" border={false} />
        {view.isError ? (
          <StatePanel
            testID="deployment-error"
            fill
            tone="short"
            message={t`Couldn’t load this deployment. Check your connection and try again.`}
            onRetry={() => void view.refetch()}
          />
        ) : (
          <LoadingPanel />
        )}
      </>
    );
  }

  const { deployment, account, events, engineUpgrades } = view.data;
  // 策略删掉后（软删）策略详情回 404：名字与当前版本号退回部署详情自带的那份（SIG-189）
  const name = strategy.data?.script.name ?? view.data.scriptName ?? "";
  const versions = strategy.data?.versions ?? [];
  const numberOf = (versionId: string) =>
    versions.find((version) => version.id === versionId)?.number ??
    (versionId === deployment.versionId ? view.data.versionNumber : undefined);
  const versionNumber = numberOf(deployment.versionId) ?? null;
  const versionLabel = (versionId: string) => {
    const number = numberOf(versionId);
    return number === undefined
      ? t`an earlier version`
      : i18n._(msg({ message: `v${ph({ version: number })}` }));
  };
  const ruleName = (ruleId: string) => ruleNameOf(version.data?.definition, ruleId);
  const banner = statusBanner(i18n, deployment, events);
  const cautionNote = resumeCautionNote(i18n, gate);
  const active = deployment.status !== "stopped";
  const live = deployment.mode === "live";
  const openInfo = (topic: StrategyInfoTopic) => () => void info.present(topic);

  const openTrade = () =>
    tradeTarget.open(
      { kind: "perp", locator: deployment.config.coin },
      { openTrade: () => router.navigate("/(tabs)/trade") },
    );
  const openStop = () =>
    void stopSheet.present({ deployment, account, name, versionNumber }).then((outcome) => {
      // 撤开仓单失败、要自己去撤：停止 sheet 原生关闭完成后再跳交易页
      if (outcome.status === "confirmed" && outcome.value === "open_trade") openTrade();
    });
  const openDrift = () => {
    const found = events.find((event) => event.kind === "position_drift");
    void driftSheet
      .present({
        deployment,
        name,
        versionNumber,
        drift:
          found?.kind === "position_drift"
            ? {
                recorded: {
                  size: found.expected,
                  entryPrice: account.position?.entryPrice ?? null,
                },
                actual: { size: found.actual, entryPrice: found.actualEntryPrice ?? null },
              }
            : null,
      })
      .then((outcome) => {
        // 选了停止：偏差 sheet 原生关闭完成后再拉起停止 sheet
        if (outcome.status === "confirmed" && outcome.value === "stop") openStop();
      });
  };
  const runBannerAction = (kind: BannerAction["kind"]) => {
    switch (kind) {
      case "review_drift":
        openDrift();
        return;
      case "bot_trading":
        router.push("/bot-trading");
        return;
      case "trading_limits":
        router.push("/bot-trading-policy");
        return;
      case "trade":
        openTrade();
        return;
    }
  };
  const resume = () =>
    void lifecycle
      .present({ action: "resume", deployment, name, versionNumber })
      .then((outcome) => {
        // 恢复时撞上仓位偏差：恢复 sheet 原生关闭完成后接偏差二选一
        if (outcome.status === "confirmed" && outcome.value === "review_drift") openDrift();
      });

  return (
    <>
      <Header title={name} border={false} />
      <ScrollView
        testID="deployment-scroll"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="px-gutter pb-10 pt-[4px]"
      >
        <DeploymentHeading
          deployment={deployment}
          versionNumber={versionNumber}
          bots={botsById}
          onOpenBot={(botId) => router.push({ pathname: "/bot-chat", params: { bot: botId } })}
        />

        {banner === null ? null : (
          <View className="mt-[16px] flex-row items-start gap-[6px]">
            <View className="min-w-0 flex-1">
              <Callout
                tone={banner.tone}
                size="md"
                title={banner.title}
                testID="deployment-banner"
                footer={
                  banner.action === null ? undefined : (
                    <BannerLink action={banner.action} onPress={runBannerAction} />
                  )
                }
              >
                {banner.body}
              </Callout>
            </View>
            <View className="pt-[12px]">
              <InfoButton
                label={t`About this status`}
                onPress={openInfo({ title: banner.title, description: banner.detail })}
              />
            </View>
          </View>
        )}

        <View className="mt-[16px]">
          <EquityHero deployment={deployment} account={account} />
        </View>
        <EquityCurveCard deployment={deployment} curve={equity.data} />
        <PerformanceCard
          deployment={deployment}
          performance={performance.data}
          openInfo={openInfo}
        />
        {active ? <PositionCard deployment={deployment} account={account} /> : null}
        <RunInfoCard
          deployment={deployment}
          versionNumber={versionNumber}
          onSwitchVersion={() =>
            void switchSheet.present({ deployment, versions, name, versionNumber })
          }
          onMute={(muted) => void mute.mutateAsync({ deploymentId: deployment.id, muted })}
          muting={mute.isPending}
          onGoLive={
            !live && quota.data?.liveEnabled === true
              ? () =>
                  router.push({
                    pathname: "/strategy-live-start",
                    params: { from: deployment.id },
                  })
              : undefined
          }
        />
        <CostsCard deployment={deployment} account={account} />
        <DeploymentActivity
          session={session}
          deployment={deployment}
          events={events}
          engineUpgrades={engineUpgrades}
          versionLabel={versionLabel}
          ruleName={ruleName}
          demand={demand}
        />
      </ScrollView>

      {active ? (
        <BottomActionBar variant="stack" testID="deployment-actions">
          {cautionNote === null ? null : (
            <Text className="mb-[8px] text-center text-label text-muted-foreground">
              {cautionNote}
            </Text>
          )}
          {/* 一主一次：Stop 是次（淡危险底，危险留给停止 sheet），Pause / Resume 是主 */}
          <View className="flex-row gap-[10px]">
            <View className="flex-1">
              <Button
                variant="destructive"
                size="large"
                full
                onPress={openStop}
                testID="deployment-stop"
              >
                {t`Stop`}
              </Button>
            </View>
            <View className="flex-1">
              {deployment.status === "running" ? (
                <Button
                  variant="primary"
                  size="large"
                  full
                  onPress={() =>
                    void lifecycle.present({ action: "pause", deployment, name, versionNumber })
                  }
                  testID="deployment-pause"
                >
                  {t`Pause`}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="large"
                  full
                  onPress={gate.kind === "review_drift" ? openDrift : resume}
                  testID="deployment-resume"
                >
                  {gate.kind === "review_drift" ? t`Review & resume` : t`Resume`}
                </Button>
              )}
            </View>
          </View>
        </BottomActionBar>
      ) : null}

      <StrategyInfoSheet sheet={info} />
      <LifecycleSheet sheet={lifecycle} session={session} />
      <SwitchVersionSheet sheet={switchSheet} session={session} />
      <StopSheet sheet={stopSheet} session={session} />
      <DriftSheet sheet={driftSheet} session={session} />
    </>
  );
}

function BannerLink({
  action,
  onPress,
}: {
  readonly action: BannerAction;
  readonly onPress: (kind: BannerAction["kind"]) => void;
}) {
  return (
    <Text
      accessibilityRole="button"
      onPress={() => onPress(action.kind)}
      className="text-body font-semibold text-info"
      testID="deployment-banner-action"
    >
      {`${action.label} ›`}
    </Text>
  );
}
