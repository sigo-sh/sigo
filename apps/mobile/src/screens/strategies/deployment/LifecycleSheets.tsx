// 部署页的暂停 / 恢复确认与换版本（SIGLA-1884，稿 `mobile-deployment-sheet-action` / `mobile-deployment-sheet-switch`；2026-11-18
// 策略 UI 评审第 3 批改版）：sheet 由部署页持有（ADR-0233）。结构统一为 标题 → 身份卡（币 · 策略名 · 市场与版本 · 模式）→ 一句结果 +
// 一句做决定要知道的补充（不放 ⓘ）→ 主按钮。恢复与换版本会用历史重新预热（同步跑完才回），预热时脚本出错留在 sheet 里给出位置；
// 实盘的恢复 / 换版本只接受手机会话（本端即手机）。
import { useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatDate } from "@sigla/shared-kernel";
import {
  usePauseDeployment,
  useResumeDeployment,
  useSwitchDeploymentVersion,
  type Deployment,
  type StrategyOwnerSession,
  type StrategyVersionSummary,
} from "@sigla/strategy";
import { readStrategyError } from "@sigla/strategy/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Button,
  Callout,
  Card,
  Coin,
  Icon,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  Tag,
  type SubjectSheet,
} from "../../../ui";
import { lifecycleFailure } from "./statusBannerCopy";

export interface LifecycleSubject {
  readonly action: "pause" | "resume";
  readonly deployment: Deployment;
  readonly name: string;
  readonly versionNumber: number | null;
}

/** 暂停 / 恢复的结局：成了 / 恢复时撞上仓位偏差（409 `POSITION_DRIFT`），由部署页接偏差二选一 sheet。 */
export type LifecycleExit = "done" | "review_drift";

export interface SwitchSubject {
  readonly deployment: Deployment;
  readonly name: string;
  readonly versionNumber: number | null;
  /** 先旧后新。 */
  readonly versions: readonly StrategyVersionSummary[];
}

/** 确认 sheet 顶部的身份卡：币 · 策略名 · 市场与版本（`BTC · 1h · v3`）· 模式（停止 / 偏差 sheet 也用）。 */
export function DeploymentIdentity({
  deployment,
  name,
  versionNumber,
}: {
  readonly deployment: Deployment;
  readonly name: string;
  readonly versionNumber: number | null;
}) {
  const { t, i18n } = useLingui();
  const { coin, interval } = deployment.config;
  const market =
    versionNumber === null
      ? `${coin} · ${interval}`
      : i18n._(
          msg({
            message: `${ph({ market: `${coin} · ${interval}` })} · v${ph({ number: versionNumber })}`,
          }),
        );
  return (
    <Card pad="none" className="flex-row items-center gap-[10px] px-[12px] py-[10px]">
      <Coin sym={coin} size={28} />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-body font-semibold text-foreground">
          {name}
        </Text>
        <Text className="text-label text-muted-foreground">{market}</Text>
      </View>
      {deployment.mode === "live" ? <Tag tone="accent">{t`Live`}</Tag> : <Tag>{t`Paper`}</Tag>}
    </Card>
  );
}

/** 一句结果 + 一句要紧的补充（原来收在 ⓘ 里的要点，sheet 里直接写出来）。 */
export function SheetSummary({ lead, more }: { readonly lead: string; readonly more: string }) {
  return (
    <View className="gap-[6px]">
      <Text className="text-body text-foreground">{lead}</Text>
      <Text className="text-label text-muted-foreground">{more}</Text>
    </View>
  );
}

export function LifecycleSheet({
  sheet,
  session,
}: {
  readonly sheet: SubjectSheet<LifecycleSubject, LifecycleExit>;
  readonly session: StrategyOwnerSession;
}) {
  return (
    <Sheet controller={sheet.controller} testID="deployment-lifecycle-native-sheet">
      {sheet.subject !== null && (
        <LifecycleBody
          subject={sheet.subject}
          session={session}
          onExit={(exit) => sheet.controller.confirm(exit)}
        />
      )}
    </Sheet>
  );
}

function LifecycleBody({
  subject,
  session,
  onExit,
}: {
  readonly subject: LifecycleSubject;
  readonly session: StrategyOwnerSession;
  readonly onExit: (exit: LifecycleExit) => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const pause = usePauseDeployment(session);
  const resume = useResumeDeployment(session);
  const [failure, setFailure] = useState<string | null>(null);
  const { deployment, action } = subject;
  const live = deployment.mode === "live";
  const interval = deployment.config.interval;
  const pausing = action === "pause";
  const summary = pausing
    ? live
      ? t`Stops new orders. Unfilled entry orders are cancelled.`
      : t`Stops new entries. Unfilled entry orders are cancelled.`
    : live
      ? i18n._(msg({ message: `Trades again from the next ${ph({ interval })} close.` }))
      : i18n._(msg({ message: `Warms up, then trades from the next ${ph({ interval })} close.` }));
  // 做决定要知道的那一句：实盘暂停仍照判回撤上限，模拟暂停仍占名额；恢复不补暂停期间的收盘
  const more = pausing
    ? live
      ? t`Your position and exit orders stay on Hyperliquid, and the drawdown cap is still checked at each close.`
      : t`Your position and its exits stay in place, and it still uses a deployment slot.`
    : live
      ? t`Candles missed while paused aren’t traded. Your trading limits and the drawdown cap still apply.`
      : t`Candles missed while paused aren’t traded. Your simulated balance and position carry over.`;
  const pending = pause.isPending || resume.isPending;
  const submit = () => {
    setFailure(null);
    const write = pausing
      ? pause.mutateAsync(deployment.id)
      : resume.mutateAsync({ deploymentId: deployment.id });
    void write.then(
      () => onExit("done"),
      (error: unknown) => {
        const info = readStrategyError(error);
        // 暂停之后交易所上的仓位又变了：恢复要先在两边之间二选一
        if (info.code === "POSITION_DRIFT") onExit("review_drift");
        else setFailure(lifecycleFailure(i18n, info));
      },
    );
  };
  const title = pausing ? t`Pause deployment` : t`Resume deployment`;
  return (
    <View>
      <SheetHeader title={title} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[16px] px-gutter pb-8 pt-[8px]"
      >
        <DeploymentIdentity
          deployment={deployment}
          name={subject.name}
          versionNumber={subject.versionNumber}
        />
        <SheetSummary lead={summary} more={more} />
        {failure === null ? null : (
          <Callout tone="short" alert testID="deployment-lifecycle-failure">
            {failure}
          </Callout>
        )}
        <Button
          variant="primary"
          size="large"
          full
          loading={pending}
          onPress={submit}
          testID="deployment-lifecycle-confirm"
        >
          {pausing ? t`Pause` : t`Resume`}
        </Button>
      </SheetScrollView>
    </View>
  );
}

export function SwitchVersionSheet({
  sheet,
  session,
}: {
  readonly sheet: SubjectSheet<SwitchSubject, void>;
  readonly session: StrategyOwnerSession;
}) {
  return (
    <Sheet controller={sheet.controller} testID="deployment-switch-native-sheet">
      {sheet.subject !== null && (
        <SwitchBody
          subject={sheet.subject}
          session={session}
          onDone={() => sheet.controller.confirm()}
        />
      )}
    </Sheet>
  );
}

function SwitchBody({
  subject,
  session,
  onDone,
}: {
  readonly subject: SwitchSubject;
  readonly session: StrategyOwnerSession;
  readonly onDone: () => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const colors = useThemeColors();
  const switchVersion = useSwitchDeploymentVersion(session);
  const { deployment } = subject;
  const newestFirst = [...subject.versions].reverse();
  const [selected, setSelected] = useState<string | null>(
    () => newestFirst.find((version) => version.id !== deployment.versionId)?.id ?? null,
  );
  const [failure, setFailure] = useState<string | null>(null);
  const target = newestFirst.find((version) => version.id === selected) ?? null;
  const live = deployment.mode === "live";
  const interval = deployment.config.interval;
  const submit = () => {
    if (target === null) return;
    setFailure(null);
    void switchVersion
      .mutateAsync({ deploymentId: deployment.id, versionId: target.id })
      .then(onDone, (error: unknown) =>
        setFailure(lifecycleFailure(i18n, readStrategyError(error))),
      );
  };
  return (
    <View>
      <SheetHeader title={t`Switch version`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[16px] px-gutter pb-8 pt-[8px]"
      >
        <DeploymentIdentity
          deployment={deployment}
          name={subject.name}
          versionNumber={subject.versionNumber}
        />
        <SheetSummary
          lead={i18n._(
            msg({
              message: `Same setup, new script version. It warms up, then trades from the next ${ph({ interval })} close.`,
            }),
          )}
          more={
            live
              ? t`Unfilled entry orders are cancelled. Exit orders keep protecting your position until the new version replaces them.`
              : t`Your simulated balance and position carry over. Unfilled entry orders are cancelled.`
          }
        />
        <Card pad="none" className="overflow-hidden" testID="deployment-switch-versions">
          {newestFirst.map((version, index) => {
            const current = version.id === deployment.versionId;
            const isSelected = version.id === selected;
            return (
              <Pressable
                key={version.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected, disabled: current }}
                disabled={current}
                onPress={() => setSelected(version.id)}
                className={`flex-row items-center gap-[10px] px-[14px] py-[12px] ${index < newestFirst.length - 1 ? "border-b border-hair" : ""}`}
              >
                <View className="min-w-0 flex-1 gap-[2px]">
                  <View className="flex-row items-center gap-[6px]">
                    <Text
                      className={`text-body font-semibold ${current ? "text-text-3" : isSelected ? "text-primary" : "text-foreground"}`}
                    >
                      {`v${version.number}`}
                    </Text>
                    {current ? (
                      <Tag>{t({ message: "Current", context: "version-badge" })}</Tag>
                    ) : null}
                  </View>
                  <Text className="text-label text-muted-foreground">
                    {current
                      ? i18n._(
                          msg({
                            message: `Saved ${ph({ date: formatDate(version.createdAt, i18n.locale) })} · Running now`,
                          }),
                        )
                      : i18n._(
                          msg({
                            message: `Saved ${ph({ date: formatDate(version.createdAt, i18n.locale) })}`,
                          }),
                        )}
                  </Text>
                </View>
                {isSelected && !current ? (
                  <Icon name="checkmark" size={18} color={colors.primary} />
                ) : null}
              </Pressable>
            );
          })}
        </Card>
        {failure === null ? null : (
          <Callout tone="short" alert testID="deployment-switch-failure">
            {failure}
          </Callout>
        )}
        <Button
          variant="primary"
          size="large"
          full
          disabled={target === null}
          loading={switchVersion.isPending}
          onPress={submit}
          testID="deployment-switch-confirm"
        >
          {target === null
            ? t`No other version`
            : i18n._(msg({ message: `Switch to v${ph({ number: target.number })}` }))}
        </Button>
      </SheetScrollView>
    </View>
  );
}
