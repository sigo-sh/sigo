// 停止与仓位偏差（SIGLA-1884，稿 `mobile-deployment-sheet-stop` / `mobile-deployment-sheet-drift`；2026-11-18 策略 UI 评审第 3 批
// 改版），sheet 由部署页持有（ADR-0233）。两张都以身份卡开头，不放 ⓘ；二选一都是一张卡里的单选行（右侧打勾，同换版本 / ChoiceSheet）
// + 主按钮，红色只给停止 sheet 最后那颗按钮。
// - 停止：模拟按最近收盘价加滑点平仓、撤全部挂单（采集落后时 NO_PRICE，部署照常运行）；实盘二选一——平仓后停（缺省）/ 只撤开仓单、
//   仓位交给所有者。没平干净（CLOSE_FAILED）或撤单失败（CANCEL_FAILED）时部署照常运行。失败态只留错误横幅（标题 + 一两句）+ 重试 /
//   改选保留 / 去交易页自己撤，选项收起；改选保留只回到选择步并选中它，仍要再点红色主按钮才停（两步确认，同稿 close-failed）。
// - 仓位偏差：并排「Strategy」与「Exchange」的方向、数量、开仓价（取最近一条 position_drift 事件，有符号数量；记录的开仓价取部署
//   账户的持仓，SIGLA-2053），二选一：按交易所实际仓位继续（恢复带 `drift: "actual"`）/ 停止（原生关闭完成后由部署页接停止 sheet）。
//   最近事件里找不到那条 position_drift 时不知道交易所上实际是什么仓位：不给「继续」（不能把未知当空仓去采用），只留停止。
import { useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatOfficialQuote, withThousands } from "@sigla/shared-kernel";
import {
  useResumeDeployment,
  useStopDeployment,
  type Deployment,
  type DeploymentAccount,
  type DriftPosition,
  type LiveStopPosition,
  type StrategyErrorInfo,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { readStrategyError, signedPositionOf } from "@sigla/strategy/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Button,
  Callout,
  Card,
  Icon,
  Row,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  type SubjectSheet,
} from "../../../ui";
import { signedQuote, toneOf } from "../strategyFormat";
import { DriftCompare } from "./DriftCompare";
import { DeploymentIdentity, SheetSummary } from "./LifecycleSheets";
import { lifecycleFailure } from "./statusBannerCopy";

export interface StopSubject {
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
  readonly name: string;
  readonly versionNumber: number | null;
}

/** 停止的结局：停了 / 撤单失败、去交易页自己撤（由部署页在原生关闭完成后跳转）。 */
export type StopExit = "stopped" | "open_trade";

export interface DriftSubject {
  readonly deployment: Deployment;
  readonly name: string;
  readonly versionNumber: number | null;
  /**
   * 最近一次发现的偏差两边的仓位（有符号数量：多正空负；记录的开仓价取部署账户的持仓，交易所上的取 position_drift 事件）；
   * 没找到事件为 null。
   */
  readonly drift: { readonly recorded: DriftPosition; readonly actual: DriftPosition } | null;
}

/** 偏差处理的结局：按实际仓位继续了 / 要停止（由部署页接停止 sheet）。 */
export type DriftExit = "continued" | "stop";

interface StopFailure {
  readonly title: string;
  /** 横幅正文：一两句完整说明（不再收进 ⓘ）。 */
  readonly detail: string;
  /** 实盘没平干净：重试平仓，或改选保留仓位后停。 */
  readonly closeFailed: boolean;
  /** 实盘撤开仓单失败：重试，或去交易页自己撤。 */
  readonly cancelFailed: boolean;
}

function stopFailure(i18n: I18n, info: StrategyErrorInfo): StopFailure {
  const { code } = info;
  const flags = { closeFailed: code === "CLOSE_FAILED", cancelFailed: code === "CANCEL_FAILED" };
  switch (code) {
    case "NO_PRICE":
      return {
        ...flags,
        title: i18n._(msg`Couldn’t stop the deployment`),
        detail: i18n._(
          msg`No 15m close in the last hour, so the position can’t be settled at a fair price. It’s still running. Try again in a few minutes.`,
        ),
      };
    case "CLOSE_FAILED":
      return {
        ...flags,
        title: i18n._(msg`Couldn’t close the position`),
        detail: i18n._(
          msg`The market close wasn’t fully filled. It’s still running, and its exit orders still protect the rest.`,
        ),
      };
    case "CANCEL_FAILED":
      return {
        ...flags,
        title: i18n._(msg`Couldn’t cancel open entry orders`),
        detail: i18n._(
          msg`Hyperliquid didn’t confirm the cancel, so it’s still running. Try again, or cancel it yourself on the trade page.`,
        ),
      };
    default:
      return {
        ...flags,
        title: i18n._(msg`Couldn’t stop the deployment`),
        detail: lifecycleFailure(i18n, info),
      };
  }
}

interface ChoiceOption<T extends string> {
  readonly key: T;
  readonly label: string;
  /** 选了它会怎样，一句话。 */
  readonly desc: string;
}

/** sheet 里的二选一：一张卡里的单选行，选中的标题用 primary、右侧打勾（同换版本列表 / ChoiceSheet）；选中后再点主按钮。 */
function ChoiceCard<T extends string>({
  label,
  options,
  value,
  onSelect,
  disabled = false,
  testID,
}: {
  readonly label: string;
  readonly options: readonly ChoiceOption<T>[];
  readonly value: T;
  readonly onSelect: (value: T) => void;
  readonly disabled?: boolean;
  /** 每行落 `${testID}-${key}`。 */
  readonly testID: string;
}) {
  const colors = useThemeColors();
  return (
    <Card
      pad="none"
      className="overflow-hidden"
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      {options.map((item, index) => {
        const selected = item.key === value;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, disabled }}
            disabled={disabled}
            onPress={() => onSelect(item.key)}
            testID={`${testID}-${item.key}`}
            className={`flex-row items-center gap-[10px] px-[14px] py-[12px] ${index < options.length - 1 ? "border-b border-hair" : ""}`}
          >
            <View className="min-w-0 flex-1 gap-[2px]">
              <Text
                className={`text-body font-semibold ${selected ? "text-primary" : "text-foreground"}`}
              >
                {item.label}
              </Text>
              <Text className="text-label text-muted-foreground">{item.desc}</Text>
            </View>
            {selected ? <Icon name="checkmark" size={18} color={colors.primary} /> : null}
          </Pressable>
        );
      })}
    </Card>
  );
}

export function StopSheet({
  sheet,
  session,
}: {
  readonly sheet: SubjectSheet<StopSubject, StopExit>;
  readonly session: StrategyOwnerSession;
}) {
  return (
    <Sheet controller={sheet.controller} testID="deployment-stop-native-sheet">
      {sheet.subject !== null && (
        <StopBody
          subject={sheet.subject}
          session={session}
          onExit={(exit) => sheet.controller.confirm(exit)}
        />
      )}
    </Sheet>
  );
}

function StopBody({
  subject,
  session,
  onExit,
}: {
  readonly subject: StopSubject;
  readonly session: StrategyOwnerSession;
  readonly onExit: (exit: StopExit) => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const stop = useStopDeployment(session);
  const [choice, setChoice] = useState<LiveStopPosition>("close");
  const [failure, setFailure] = useState<StopFailure | null>(null);
  const { deployment, account } = subject;
  const { position } = account;
  const live = deployment.mode === "live";
  const coin = deployment.config.coin;
  const choose = live && position !== null;
  const choices: readonly ChoiceOption<LiveStopPosition>[] = [
    {
      key: "close",
      label: t`Close position & stop`,
      desc: t`Closes at market and cancels all orders.`,
    },
    {
      key: "keep",
      label: t`Keep position & stop`,
      desc: t`Cancels entry orders. Exit orders and the safety stop stay.`,
    },
  ];
  const submit = (positionChoice: LiveStopPosition) => {
    setFailure(null);
    void stop
      .mutateAsync({ deploymentId: deployment.id, ...(live ? { position: positionChoice } : {}) })
      .then(
        () => onExit("stopped"),
        (error: unknown) => setFailure(stopFailure(i18n, readStrategyError(error))),
      );
  };

  let confirmLabel = t`Stop deployment`;
  if (failure?.closeFailed === true) confirmLabel = t`Retry close`;
  else if (failure !== null) confirmLabel = t`Retry`;
  else if (choose)
    confirmLabel = choices.find((item) => item.key === choice)?.label ?? confirmLabel;

  return (
    <View>
      <SheetHeader title={t`Stop deployment`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[14px] px-gutter pb-8 pt-[8px]"
      >
        <DeploymentIdentity
          deployment={deployment}
          name={subject.name}
          versionNumber={subject.versionNumber}
        />
        {failure === null ? null : (
          <Callout
            tone="short"
            size="md"
            alert
            title={failure.title}
            testID="deployment-stop-failure"
          >
            {failure.detail}
          </Callout>
        )}
        {failure !== null ? null : choose ? (
          <>
            <Text className="text-body text-muted-foreground">
              {i18n._(
                msg({
                  message: `What happens to the ${ph({ size: withThousands(position.size) })} ${ph({ coin })} ${ph({ side: position.direction === "long" ? t`long` : t`short` })}?`,
                }),
              )}
            </Text>
            <ChoiceCard
              label={t`What happens to the position`}
              options={choices}
              value={choice}
              onSelect={setChoice}
              testID="deployment-stop"
            />
          </>
        ) : (
          <>
            <Text className="text-body text-muted-foreground">
              {live
                ? t`Cancels this deployment’s open entry orders and stops.`
                : t`Closes at the latest 15m close plus slippage and cancels all orders.`}
            </Text>
            {live || position === null ? null : (
              <Card pad="none" className="overflow-hidden">
                <Row
                  label={t`Position`}
                  value={i18n._(
                    msg({
                      message: `${ph({ side: position.direction === "long" ? t`Long` : t`Short` })} ${ph({ size: withThousands(position.size) })} ${ph({ coin })}`,
                    }),
                  )}
                  size="sm"
                  inset
                />
                {/* 这里的价是部署自身周期的最近收盘（未实现盈亏按它算），实际平仓按服务端最近 15m 收盘，所以标签写部署周期 */}
                <Row
                  label={i18n._(
                    msg({
                      message: `Latest ${ph({ interval: deployment.config.interval })} close`,
                    }),
                  )}
                  value={formatOfficialQuote(deployment.lastClose)}
                  sub="USDC"
                  size="sm"
                  mono
                  inset
                  divider
                />
                <Row
                  label={t`Unrealized PnL`}
                  value={signedQuote(position.unrealizedPnl)}
                  sub="USDC"
                  tone={toneOf(position.unrealizedPnl)}
                  size="sm"
                  mono
                  inset
                  divider
                />
              </Card>
            )}
          </>
        )}
        {failure === null ? (
          <Text className="text-label text-text-3">{t`A stopped deployment can’t be resumed.`}</Text>
        ) : null}
        <Button
          variant="destructive"
          size="large"
          full
          loading={stop.isPending}
          onPress={() => submit(choice)}
          testID="deployment-stop-confirm"
        >
          {confirmLabel}
        </Button>
        {failure?.closeFailed === true ? (
          <Button
            variant="secondary"
            size="large"
            full
            disabled={stop.isPending}
            onPress={() => {
              // 不直接提交：清掉失败态回到选择步、选中保留，等用户再点红色主按钮
              setFailure(null);
              setChoice("keep");
            }}
            testID="deployment-stop-keep-instead"
          >
            {t`Keep position instead`}
          </Button>
        ) : null}
        {failure?.cancelFailed === true ? (
          <Button
            variant="secondary"
            size="large"
            full
            disabled={stop.isPending}
            onPress={() => onExit("open_trade")}
            testID="deployment-stop-open-trade"
          >
            {i18n._(msg({ message: `Go to ${ph({ coin })} trade` }))}
          </Button>
        ) : null}
      </SheetScrollView>
    </View>
  );
}

export function DriftSheet({
  sheet,
  session,
}: {
  readonly sheet: SubjectSheet<DriftSubject, DriftExit>;
  readonly session: StrategyOwnerSession;
}) {
  return (
    <Sheet controller={sheet.controller} testID="deployment-drift-native-sheet">
      {sheet.subject !== null && (
        <DriftBody
          subject={sheet.subject}
          session={session}
          onExit={(exit) => sheet.controller.confirm(exit)}
        />
      )}
    </Sheet>
  );
}

function DriftBody({
  subject,
  session,
  onExit,
}: {
  readonly subject: DriftSubject;
  readonly session: StrategyOwnerSession;
  readonly onExit: (exit: DriftExit) => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const resume = useResumeDeployment(session);
  const { deployment, drift } = subject;
  const [choice, setChoice] = useState<"continue" | "stop">(drift === null ? "stop" : "continue");
  const [failure, setFailure] = useState<string | null>(null);
  const { coin, interval } = deployment.config;
  const actual = signedPositionOf(drift === null ? null : drift.actual.size);
  const flat = actual !== null && actual.direction === null;
  const adopt =
    actual === null
      ? null
      : actual.direction === null
        ? i18n._(
            msg({ message: `Continue with no position · resumes next ${ph({ interval })} close` }),
          )
        : actual.direction === "long"
          ? i18n._(
              msg({
                message: `Adopt the ${ph({ size: withThousands(actual.size) })} ${ph({ coin })} long · resumes next ${ph({ interval })} close`,
              }),
            )
          : i18n._(
              msg({
                message: `Adopt the ${ph({ size: withThousands(actual.size) })} ${ph({ coin })} short · resumes next ${ph({ interval })} close`,
              }),
            );
  // 不知道交易所上的仓位（adopt === null）就没有「继续」这一项
  const options: readonly ChoiceOption<"continue" | "stop">[] = [
    ...(adopt === null
      ? []
      : [{ key: "continue" as const, label: t`Continue with the exchange position`, desc: adopt }]),
    {
      key: "stop",
      label: t`Stop`,
      desc: flat ? t`No position left to close` : t`Then choose to close or keep the position`,
    },
  ];
  const submit = () => {
    // 选停止只是去停止 sheet（原生关闭完成后由部署页接），红色按钮留给那一步
    if (choice === "stop") {
      onExit("stop");
      return;
    }
    if (drift === null) return;
    setFailure(null);
    void resume.mutateAsync({ deploymentId: deployment.id, drift: "actual" }).then(
      () => onExit("continued"),
      (error: unknown) => setFailure(lifecycleFailure(i18n, readStrategyError(error))),
    );
  };
  return (
    <View>
      <SheetHeader title={t`Position changed`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[14px] px-gutter pb-8 pt-[8px]"
      >
        <DeploymentIdentity
          deployment={deployment}
          name={subject.name}
          versionNumber={subject.versionNumber}
        />
        <SheetSummary
          lead={i18n._(
            msg({
              message: `Paused because your ${ph({ coin })} position changed outside the strategy. Choose how to continue.`,
            }),
          )}
          more={
            flat
              ? t`Nothing is traded while the deployment is paused.`
              : t`Exit orders on Hyperliquid keep protecting the position while you decide.`
          }
        />
        {drift === null ? (
          <Callout
            tone="warning"
            title={t`Couldn’t load the exchange position`}
            testID="deployment-drift-unknown"
          >
            {t`Close this and try again in a minute, or stop the deployment.`}
          </Callout>
        ) : (
          <DriftCompare coin={coin} recorded={drift.recorded} actual={drift.actual} />
        )}
        {failure === null ? null : (
          <Callout tone="short" alert testID="deployment-drift-failure">
            {failure}
          </Callout>
        )}
        <ChoiceCard
          label={t`How to continue`}
          options={options}
          value={choice}
          onSelect={setChoice}
          disabled={resume.isPending}
          testID="deployment-drift"
        />
        <Button
          variant="primary"
          size="large"
          full
          loading={resume.isPending}
          onPress={submit}
          testID="deployment-drift-confirm"
        >
          {choice === "stop" ? t`Stop…` : t`Continue`}
        </Button>
      </SheetScrollView>
    </View>
  );
}
