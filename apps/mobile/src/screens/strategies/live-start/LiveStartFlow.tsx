// 开实盘流程（SIGLA-2053，钉稿 `mobile-live-start`，spec §11.1 / §11.2 / §11.7）：检查 → 设置 → 确认，同一屏切步。来源 = 照抄一个
// 模拟部署（部署页 Go live）或版本 + 运行配置（策略页 Go live）。标题与最后一步主按钮都叫 Go live；全流程只两个 ⓘ（检查步「上真钱
// 意味着什么」、设置步回撤上限），开始前的一句（先设逐仓杠杆、下一根收盘起交易）写在主按钮上方（2026-11-18 策略 UI 评审第 4 批）。
// - 检查：后端逐条判定（与启动同一份）。有和初始资金无关的行没过，或有清单外的原因，停在这一步；资金类没过不拦（大佬 11-11 裁决），
//   修复链接直接到设置步。屏重新拿到焦点就重拉，所有者去改了设置回来能看到新结果。
// - 设置 / 确认：表单在 `useLiveStartForm`。开实盘先经 Bot 设逐仓杠杆，同步跑完才回；开成了换到部署页，没开成留在确认步。
// 页头返回在设置 / 确认步回上一步（`usePreventRemove`），开实盘途中不让离开。
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useNavigation, usePreventRemove } from "expo-router/react-navigation";

import type { MarketDataDemand } from "@sigla/shared-kernel";
import {
  useLiveStartChecks,
  type LiveStartReport,
  type LiveStartSource,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { readStrategyError, signedPositionOf } from "@sigla/strategy/shell";

import { useTradeTargetSelection } from "../../../platform/market-picker/tradeTarget";
import {
  BottomActionBar,
  Button,
  FormScrollView,
  Header,
  LoadingPanel,
  StatePanel,
  useSheetWith,
} from "../../../ui";
import { StrategyInfoSheet, type StrategyInfoTopic } from "../StrategyInfo";
import { LiveStartChecks } from "./LiveStartChecks";
import { LiveStartConfirm } from "./LiveStartConfirm";
import { liveStartGroups, type LiveStartFix } from "./liveStartRows";
import { LiveStartSetup } from "./LiveStartSetup";
import { useLiveStartForm, type LiveStartForm } from "./useLiveStartForm";

type Step = "checks" | "setup" | "confirm";

const PREVIOUS: Readonly<Record<Step, Step>> = {
  checks: "checks",
  setup: "checks",
  confirm: "setup",
};

export function LiveStartFlow({
  session,
  source,
  demand,
}: {
  readonly session: StrategyOwnerSession;
  readonly source: LiveStartSource;
  readonly demand: MarketDataDemand;
}) {
  const { t } = useLingui();
  const checks = useLiveStartChecks(session, source, demand);
  const checksError = readStrategyError(checks.error);
  if (checks.data !== undefined)
    return (
      <LiveStartSteps
        session={session}
        report={checks.data}
        onRetry={() => void checks.refetch()}
      />
    );
  const disabled = checksError.code === "LIVE_DISABLED";
  return (
    <>
      <Header title={t`Go live`} border={false} />
      {checks.isError ? (
        <StatePanel
          testID="live-start-error"
          fill
          tone={disabled ? "neutral" : "short"}
          message={
            disabled
              ? t`Live trading isn’t open yet.`
              : t`Couldn’t run the checks. Check your connection and try again.`
          }
          onRetry={() => void checks.refetch()}
        />
      ) : (
        <LoadingPanel />
      )}
    </>
  );
}

function LiveStartSteps({
  session,
  report,
  onRetry,
}: {
  readonly session: StrategyOwnerSession;
  readonly report: LiveStartReport;
  readonly onRetry: () => void;
}) {
  const tradeTarget = useTradeTargetSelection();
  const { t, i18n } = useLingui();
  const router = useRouter();
  const navigation = useNavigation();
  const form = useLiveStartForm(session, report);
  const position = signedPositionOf(report.facts.account?.position ?? null);
  const info = useSheetWith<StrategyInfoTopic>();
  const { subject } = report;
  const [step, setStep] = useState<Step>("checks");
  /** 开成了、正在换到部署页：放行这一次离开。 */
  const leaving = useRef(false);

  const holding = step !== "checks" || form.starting;
  usePreventRemove(holding, ({ data }) => {
    if (leaving.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (!form.starting) setStep(PREVIOUS[step]);
  });
  // 同步原生栈的右滑开关（外部系统）：拦着返回时关掉右滑，免得页面滑走再弹回
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !holding });
  }, [holding, navigation]);

  const openInfo = (topic: StrategyInfoTopic) => void info.present(topic);
  const fix = (to: LiveStartFix) => {
    switch (to.kind) {
      case "capital":
        setStep("setup");
        return;
      case "policy":
        router.push("/bot-trading-policy");
        return;
      case "delegation":
        router.push("/bot-trading");
        return;
      case "trade":
        tradeTarget.open(
          { kind: "perp", locator: subject.config.coin },
          { openTrade: () => router.navigate("/(tabs)/trade") },
        );
        return;
      case "deployment":
        router.push({ pathname: "/strategy-deployment", params: { id: to.deploymentId } });
        return;
      case "strategies":
        router.navigate("/strategies");
        return;
      case "strategy":
        router.push({ pathname: "/strategy", params: { id: subject.scriptId } });
        return;
    }
  };
  const start = () =>
    form.submit((deploymentId) => {
      leaving.current = true;
      router.replace({ pathname: "/strategy-deployment", params: { id: deploymentId } });
    });

  return (
    <>
      <Header title={t`Go live`} border={false} />
      <FormScrollView
        testID="live-start-scroll"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="gap-[16px] px-gutter pb-10 pt-[4px]"
      >
        <StepBar step={step} />
        {step === "checks" ? (
          <LiveStartChecks
            report={report}
            groups={liveStartGroups(i18n, report, position)}
            onFix={fix}
            onInfo={openInfo}
            onRetry={onRetry}
          />
        ) : null}
        {step === "setup" ? <LiveStartSetup report={report} form={form} onInfo={openInfo} /> : null}
        {step === "confirm" ? (
          <LiveStartConfirm
            report={report}
            form={form}
            onViewBacktest={(backtestId) =>
              router.push({
                pathname: "/strategy-backtest",
                params: { id: backtestId, name: subject.scriptName },
              })
            }
          />
        ) : null}
      </FormScrollView>

      <BottomActionBar variant="stack" testID="live-start-actions">
        <StepAction step={step} report={report} form={form} onNext={setStep} onStart={start} />
      </BottomActionBar>
      <StrategyInfoSheet sheet={info} />
    </>
  );
}

/** 顶部三段进度：到过的段点亮，当前段字加粗。 */
function StepBar({ step }: { readonly step: Step }) {
  const { t } = useLingui();
  const steps: readonly (readonly [Step, string])[] = [
    ["checks", t`Checks`],
    ["setup", t`Setup`],
    ["confirm", t`Confirm`],
  ];
  const current = steps.findIndex(([key]) => key === step);
  return (
    <View className="flex-row gap-[6px]" testID="live-start-steps">
      {steps.map(([key, label], index) => (
        <View key={key} className="flex-1 gap-[6px]">
          <View
            className={`h-[3px] rounded-full ${index <= current ? "bg-primary" : "bg-fill-2"}`}
          />
          <Text
            className={`text-label ${index === current ? "font-semibold text-foreground" : "font-medium text-text-3"}`}
          >
            {label}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** 屏底那一步的主按钮：检查步 Continue（后端说挡着就灰）/ 设置步 Review / 确认步 Go live（没勾风险确认就灰）。 */
function StepAction({
  step,
  report,
  form,
  onNext,
  onStart,
}: {
  readonly step: Step;
  readonly report: LiveStartReport;
  readonly form: LiveStartForm;
  readonly onNext: (step: Step) => void;
  readonly onStart: () => void;
}) {
  const { t, i18n } = useLingui();
  switch (step) {
    case "checks":
      return (
        <Button
          variant="primary"
          size="large"
          full
          disabled={report.blocked}
          onPress={() => onNext("setup")}
          testID="live-start-continue"
        >
          {t`Continue`}
        </Button>
      );
    case "setup":
      return (
        <Button
          variant="primary"
          size="large"
          full
          disabled={!form.valid}
          onPress={() => onNext("confirm")}
          testID="live-start-review"
        >
          {t`Review`}
        </Button>
      );
    case "confirm":
      return (
        <>
          {/* 开始前会发生什么（原来收在 ⓘ 里）：先给该币设逐仓杠杆，再从下一根收盘起交易 */}
          <Text className="mb-[10px] text-center text-label text-text-3">
            {i18n._(
              msg({
                message: `Sets ${ph({ coin: report.subject.config.coin })} to ${ph({ leverage: report.subject.config.leverage })}× isolated, then trades from the next ${ph({ interval: report.subject.config.interval })} close.`,
              }),
            )}
          </Text>
          <Button
            variant="primary"
            size="large"
            full
            disabled={!form.confirmed || form.starting}
            loading={form.starting}
            onPress={onStart}
            testID="live-start-submit"
          >
            {submitLabel(form, {
              starting: t`Setting leverage…`,
              retry: t`Try again`,
              start: t`Go live`,
            })}
          </Button>
        </>
      );
  }
}

/** 确认步主按钮的字：设杠杆中 / 没开成重试 / 开实盘。 */
function submitLabel(
  form: LiveStartForm,
  labels: { readonly starting: string; readonly retry: string; readonly start: string },
): string {
  if (form.starting) return labels.starting;
  if (form.failure !== null) return labels.retry;
  return labels.start;
}
