// Enable Trading 说明窗 sheet（issue 02，ADR-0058）——签名前的透明度开示 + 连签触发。
//
// 明确的 Enable Trading 入口或被拦交易写意图经全壳 TradingWriteIntentProvider 拉起本 sheet；
// 进入 NeedsEnableTrading 本身绝不自动弹。
// sheet 由写意图门宿主持有（`useAccountGate().requestTradingAccess()`，ADR-0233）；本组件是 body，出口经 `onExit`。
//
// 连签唯一真源 = readiness.enableTrading（AuthSession approveAgent + approveBuilderFee 连签，金库 master 签）。
// 本窗只做：读就绪快照渲染步骤/进度 + 触发签名 + 成功收起。就绪（Ready）即使命完成自动 back。
// **真·非交互签名 + 成交确认走 testnet QA（HITL）。**
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ApprovalStep } from "@sigla/account";
import { walletErrorKindOf } from "@sigla/account/shell";

import { platformRuntime } from "../../../boot/platformRuntime";
import { describeEnableTradingError } from "../../../platform/auth/enableTradingError";
import { useTradingReadiness } from "../../../platform/auth/useTradingReadiness";
import { PresentationErrorText } from "../../../platform/errors/PresentationErrorText";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { AccountGateSheetProps } from "../../../platform/trading-write-intent/accountGate";
import { Button, Callout, Icon, IconHero, SheetHeader, type IconName } from "../../../ui";

interface StepMeta {
  readonly icon: IconName;
  readonly title: string;
  readonly body: string;
  readonly note?: string;
}

export function EnableTradingSheet({ onExit }: AccountGateSheetProps) {
  return <LocalEnableTradingSheet onExit={onExit} />;
}

function LocalEnableTradingSheet({ onExit }: Pick<AccountGateSheetProps, "onExit">) {
  // 现读 readiness，不收 prop：sheet 由写意图门命令式打开，prop 只是打开那一刻的快照——连签进度与失败
  // （如未入金被 HL 拒的「先入金」）发生在打开之后，快照里永远看不到（SIGLA-1484 设备实测）。
  const readiness = useTradingReadiness();
  const enableErrorKind = walletErrorKindOf(readiness.enableError);
  const colors = useThemeColors();
  const { t, i18n } = useLingui();
  const maxFeeRate = platformRuntime.network.getBuilderMaxFeeRate();
  const stepMeta: Record<ApprovalStep, StepMeta> = {
    agent: {
      icon: "flash-outline",
      title: t`Authorize trading agent`,
      body: t`Authorize an API wallet to submit trading actions for your account, so you won’t need to sign each order manually.`,
      note: t`Sigla uses the API wallet for orders, cancellations, leverage changes, and isolated-margin changes. Transfers and withdrawals still require your master wallet.`,
    },
    builderFee: {
      icon: "pricetag-outline",
      title: t`Confirm platform fee`,
      body: i18n._(
        msg({
          message: `Authorize Sigla to charge up to ${ph({ maxFeeRate })} of filled notional as a builder fee.`,
        }),
      ),
    },
  };
  const approvalStepLabel: Record<ApprovalStep, string> = {
    agent: t`Approve agent`,
    builderFee: t`Approve builder fee`,
  };

  const [confirming, setConfirming] = useState(false);
  const isEnabling = readiness.isEnabling || confirming;

  // 已开启（连签走到 Ready）→ 说明窗使命完成，自动收起回交易屏。
  useEffect(() => {
    if (readiness.status === "Ready") onExit({ kind: "completed" });
  }, [readiness.status, onExit]);

  const onConfirm = () => {
    setConfirming(true);
    void readiness
      .enableTrading()
      .then((ok) => {
        if (ok) onExit({ kind: "completed" });
      })
      .finally(() => setConfirming(false));
  };

  const steps = readiness.steps;
  let label = readiness.enableError !== null ? t`Try enabling again` : t`Confirm and enable`;
  if (isEnabling) {
    if (readiness.activeStep === null) {
      label = t`Signing…`;
    } else {
      const index = steps.indexOf(readiness.activeStep);
      const position = index >= 0 ? index + 1 : 1;
      const total = steps.length || 1;
      const part = `${position}/${total} ${approvalStepLabel[readiness.activeStep]}`;
      label = i18n._(msg({ message: `Signing… (${ph({ part })})` }));
    }
  }
  const errorText = describeEnableTradingError(i18n, readiness.enableError);

  return (
    <>
      <SheetHeader title={t`Enable trading`} />
      <View testID="enable-trading-sheet" className="px-5">
        {/* 头部：盾牌 + 一次性 N 步说明 */}
        <IconHero icon="shield-checkmark-outline" tone="info" size="sm">
          {i18n._(
            msg({
              message: `A one-time ${ph({ count: steps.length || 1 })}-step authorization; after that you won’t need to sign each order.`,
            }),
          )}
        </IconHero>

        {/* 授权步骤卡 */}
        <View className="mt-4 gap-2">
          {steps.map((step, i) => {
            const meta = stepMeta[step];
            return (
              <View key={step} className="flex-row gap-3 rounded-lg bg-fill-2 px-3 py-3">
                {/* 步骤徽标与头图同取 info 色（SIGLA-1604），一窗只一种强调色 */}
                <View className="h-7 w-7 items-center justify-center rounded-full bg-info/10">
                  <Icon name={meta.icon} size={15} color={colors.info} />
                </View>
                <View className="flex-1 gap-1">
                  <View className="flex-row items-center gap-1.5">
                    <Text className="text-caption font-medium text-text-3">
                      {i18n._(msg({ message: `Step ${ph({ number: i + 1 })}` }))}
                    </Text>
                    <Text className="text-body font-semibold text-foreground">{meta.title}</Text>
                  </View>
                  <Text className="font-normal text-label leading-[18px] text-muted-foreground">
                    {meta.body}
                  </Text>
                  {meta.note !== undefined && (
                    <View className="flex-row items-center gap-1">
                      <Icon name="shield-checkmark" size={12} color={colors.primary} />
                      <Text className="font-normal text-label text-primary">{meta.note}</Text>
                    </View>
                  )}
                </View>
              </View>
            );
          })}
        </View>

        {/* 连签错误：映射成可行动文案。
          该文案恒为稳定摘要，两种模式下都原样显示；Display Verbose Errors 为 ON 时才由投影追加一条
          命中闭合 allowlist 的净化技术原因（provider 原文永不透传，SIGLA-501）。 */}
        {errorText !== null && (
          <Callout
            tone="short"
            title={t`Couldn’t enable trading`}
            footer={
              <PresentationErrorText
                testID="enable-trading-error"
                summary={errorText}
                cause={readiness.enableError}
              />
            }
            className="mt-2"
          />
        )}

        {/* 名额满（SIGLA-1394）：错误态直达账户页 Access，撤掉一把再回来重试。 */}
        {enableErrorKind === "agentLimitReached" && (
          <View className="mt-2">
            <Button
              variant="secondary"
              full
              testID="enable-trading-manage-access"
              onPress={() => onExit({ kind: "navigate", href: "/account-detail" })}
            >{t`Manage access`}</Button>
          </View>
        )}

        {/* 确认并开启（连签中禁用 + 显进度） */}
        <View className="mt-4">
          <Button variant="primary" size="large" full loading={isEnabling} onPress={onConfirm}>
            {label}
          </Button>
        </View>
      </View>
    </>
  );
}
