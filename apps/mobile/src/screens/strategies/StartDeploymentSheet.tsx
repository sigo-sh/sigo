// 启动模拟部署（SIGLA-1884，稿 `mobile-deployment-sheet-start`；2026-11-18 策略 UI 评审第 3 批对齐 web 的「Start paper trading」
// 弹窗）：策略页「Paper trade」拉起，由策略页持有（ADR-0233）。选好的版本 + 运行配置（摘要只读：Version、Setup = 市场与杠杆一行，
// 取最近一次回测用的那份）+ 模拟初始资金（默认 10,000 USDC）+ 可选回撤上限。sheet 里不放 ⓘ，说明直接写在字段下与底部一行。
// 活跃部署（运行中 + 暂停中，模拟实盘共用）每人 10 个，满了按钮置灰。启动时用历史预热（同步跑完才回），预热出错留在 sheet 里
// 给出位置；成功后交回部署 id，由策略页在原生关闭完成后进部署页。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { safeBN, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useStartDeployment,
  useStrategyQuota,
  type StoredRunConfig,
  type StrategyOwnerSession,
  type StrategyVersionSummary,
} from "@sigla/strategy";
import { readStrategyError } from "@sigla/strategy/shell";

import {
  Button,
  Callout,
  Card,
  Field,
  FieldError,
  Row,
  SettingsRow,
  Sheet,
  SheetHeader,
  SheetScrollView,
  Tag,
  Toggle,
  type SubjectSheet,
} from "../../ui";
import { lifecycleFailure } from "./deployment/statusBannerCopy";

export interface StartSubject {
  readonly scriptName: string;
  readonly version: StrategyVersionSummary;
  /** 是不是最新版本：对话里旧回测卡点 Paper trade 会照旧版本开，版本行标「Not latest」（2026-11-23 策略稿裁决 #9）。 */
  readonly latest: boolean;
  /** 用哪份运行配置（最近一次回测的那份）；还没有为 null。 */
  readonly runConfig: Pick<StoredRunConfig, "id" | "config"> | null;
}

/** 结局：启动了（交回部署 id）/ 名额满了、去策略列表停掉一个。都由策略页在原生关闭完成后跳转。 */
export type StartExit =
  | { readonly kind: "started"; readonly deploymentId: string }
  | { readonly kind: "view_strategies" };

/** 模拟资金的默认值（同服务端缺省）。 */
const DEFAULT_PAPER_CAPITAL = "10000";
/** 回撤上限打开时的初值（%）。 */
const DEFAULT_DRAWDOWN_PCT = "25";

const DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

export function StartDeploymentSheet({
  sheet,
  session,
  demand,
}: {
  readonly sheet: SubjectSheet<StartSubject, StartExit>;
  readonly session: StrategyOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  return (
    <Sheet controller={sheet.controller} size="large" testID="deployment-start-native-sheet">
      {sheet.subject !== null && (
        <StartForm
          subject={sheet.subject}
          session={session}
          demand={demand}
          onExit={(exit) => sheet.controller.confirm(exit)}
        />
      )}
    </Sheet>
  );
}

export function StartForm({
  subject,
  session,
  demand,
  onExit,
}: {
  readonly subject: StartSubject;
  readonly session: StrategyOwnerSession;
  readonly demand: MarketDataDemand;
  readonly onExit: (exit: StartExit) => void;
}) {
  const { t, i18n } = useLingui();
  const start = useStartDeployment(session);
  const quota = useStrategyQuota(session, demand);
  const [capital, setCapital] = useState(DEFAULT_PAPER_CAPITAL);
  const [capOn, setCapOn] = useState(false);
  const [cap, setCap] = useState(DEFAULT_DRAWDOWN_PCT);
  const [failure, setFailure] = useState<string | null>(null);
  const { runConfig } = subject;
  const slots = quota.data?.deployments;
  const full = slots !== undefined && slots.active >= slots.limit;
  const capitalError =
    DECIMAL.test(capital) && safeBN(capital).gt(0) ? null : t`Enter an amount above 0`;
  const capError =
    !capOn || (DECIMAL.test(cap) && safeBN(cap).gt(0) && safeBN(cap).lte(100))
      ? null
      : t`Enter a percentage between 0 and 100`;
  const canStart = runConfig !== null && !full && capitalError === null && capError === null;

  const submit = () => {
    if (!canStart) return;
    setFailure(null);
    void start
      .mutateAsync({
        versionId: subject.version.id,
        runConfigId: runConfig.id,
        capital,
        ...(capOn ? { maxDrawdownPct: cap } : {}),
      })
      .then(
        (deployment) => onExit({ kind: "started", deploymentId: deployment.id }),
        (error: unknown) => {
          const info = readStrategyError(error);
          setFailure(
            info.code === "DEPLOYMENT_QUOTA_EXCEEDED"
              ? t`All active slots are in use. Stop one to start another.`
              : lifecycleFailure(i18n, info),
          );
        },
      );
  };
  // 底部一行：何时开始 + 占几个名额（同 web）；名额满时上面已有横幅，这里只说何时开始
  const startsLine = [
    runConfig === null
      ? null
      : i18n._(
          msg({
            message: `Starts at the next ${ph({ interval: runConfig.config.interval })} close.`,
          }),
        ),
    slots === undefined || full
      ? null
      : i18n._(msg({ message: `Uses 1 of your ${ph({ limit: slots.limit })} deployment slots.` })),
  ].filter((part) => part !== null);

  return (
    <View className="flex-1">
      <SheetHeader title={t`Start paper trading`} />
      <SheetScrollView
        contentContainerClassName="gap-[16px] px-gutter pb-10 pt-[8px]"
        showsVerticalScrollIndicator={false}
      >
        {full ? (
          <Callout
            tone="warning"
            size="md"
            title={i18n._(
              msg({
                message: `All ${ph({ limit: slots.limit })} active slots are in use`,
              }),
            )}
            testID="deployment-start-quota-full"
            footer={
              <Text
                accessibilityRole="button"
                onPress={() => onExit({ kind: "view_strategies" })}
                className="text-body font-semibold text-info"
                testID="deployment-start-view-strategies"
              >
                {`${t`View strategies`} ›`}
              </Text>
            }
          >
            {t`Stop one to start another.`}
          </Callout>
        ) : null}
        {runConfig === null ? (
          <Callout tone="neutral" size="md" testID="deployment-start-no-config">
            {t`Run a backtest first to pick the market and leverage.`}
          </Callout>
        ) : (
          <Card pad="none" className="overflow-hidden">
            <Row label={t`Strategy`} value={subject.scriptName} inset />
            <Row
              label={t`Version`}
              value={`v${subject.version.number}`}
              trailing={
                subject.latest ? undefined : (
                  <View testID="deployment-start-not-latest">
                    <Tag tone="warning">{t`Not latest`}</Tag>
                  </View>
                )
              }
              inset
              divider
            />
            <Row
              label={t`Setup`}
              value={`${runConfig.config.coin} · ${runConfig.config.interval} · ${runConfig.config.leverage}×`}
              inset
              divider
            />
          </Card>
        )}

        <View className="gap-[7px]">
          <Field
            label={t`Initial capital`}
            value={capital}
            onChangeText={setCapital}
            inputMode="decimal"
            unit="USDC"
            testID="deployment-start-capital"
          />
          {capitalError === null ? (
            <Text className="px-[4px] text-label text-text-3">{t`Simulated funds. No real orders are placed.`}</Text>
          ) : (
            <FieldError>{capitalError}</FieldError>
          )}
        </View>

        <View className="gap-[7px]">
          <Card pad="none" className="overflow-hidden">
            <SettingsRow
              label={t`Drawdown cap`}
              sub={t`Optional`}
              control={
                <Toggle
                  on={capOn}
                  onChange={setCapOn}
                  accessibilityLabel={t`Drawdown cap`}
                  testID="deployment-start-cap-toggle"
                />
              }
              last
            />
          </Card>
          {capOn ? (
            <>
              <Field
                label={t`Stop when equity falls from its peak by`}
                value={cap}
                onChangeText={setCap}
                inputMode="decimal"
                unit="%"
                testID="deployment-start-cap"
              />
              {capError === null ? null : <FieldError>{capError}</FieldError>}
            </>
          ) : null}
          <Text className="px-[4px] text-label text-text-3">{t`Past this drop from its peak, it closes the position and stops.`}</Text>
        </View>

        {startsLine.length === 0 ? null : (
          <Text
            className="px-[4px] text-body text-muted-foreground"
            testID="deployment-start-starts"
          >
            {startsLine.join(" ")}
          </Text>
        )}

        {failure === null ? null : (
          <Callout tone="short" alert testID="deployment-start-failure">
            {failure}
          </Callout>
        )}
        <Button
          variant="primary"
          size="large"
          full
          disabled={!canStart}
          loading={start.isPending}
          onPress={submit}
          testID="deployment-start-confirm"
        >
          {t`Start paper trading`}
        </Button>
      </SheetScrollView>
    </View>
  );
}
