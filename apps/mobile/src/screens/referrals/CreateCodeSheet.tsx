// Create Code sheet（SIGLA-1390）—— 同 web `CreateCodeDialog`，按 `referrerState.stage` 分三形：
// needToCreateCode → 输入框 + Create，提交前**无条件**二次确认（`registerReferrer` 永久不可逆，不受下单确认偏好影响；
// 同 sheet 内翻到确认页）；needToTrade → 还需成交量提示；ready → 推荐链接 + 复制。
// 分成百分比取 `/shell` 的 `resolveReferralBenefits`（`benefits` 缺席回落官方默认 10% / 4%），不写死。
import { useState } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useCreateCodeAction,
  useReferral,
  useReferralCodeInput,
  type ReferrerState,
} from "@sigla/referrals";
import { resolveReferralBenefits } from "@sigla/referrals/shell";
// 保留调用名：Lingui 占位符注释记的是调用表达式（改名即 .po 漂移）。
import {
  formatTrimmedPercent as formatReferralPercent,
  formatOfficialUsd as formatReferralUsd,
} from "@sigla/shared-kernel";

import { siglaWebOrigin } from "../../platform/api/siglaOrigins";
import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { SubmitFeedbackNotice } from "../../platform/feedback/SubmitFeedbackNotice";
import { useSheetSubmitFeedback } from "../../platform/feedback/useSheetSubmitFeedback";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { Button, Field, SheetHeader, useCopy } from "../../ui";

/** 推荐链接落在与当前网络同口径的 web 站点。 */
function joinLinkOf(code: string): string {
  return `${siglaWebOrigin()}/join/${code}`;
}

/**
 * `initial` 是开 sheet 那一刻的快照；sheet 开着时读模型刷新以活数据为准（不可逆动作不能按陈旧阶段放行）。
 * `onDone` = 创建成功后关掉宿主 sheet（宿主是 Referrals 屏自持的原生 sheet）。
 */
export function CreateCodeSheet({
  initial,
  onDone,
}: {
  readonly initial: ReferrerState;
  readonly onDone: () => void;
}) {
  const { t } = useLingui();
  const { copy, isCopied } = useCopy();
  const live = useReferral(useAuthedAddress(), useScreenDemand()).data;
  const state = live?.state ?? initial;
  const [code, onCodeInput] = useReferralCodeInput();
  const [confirming, setConfirming] = useState(false);
  const action = useCreateCodeAction({ code, state });
  const { feedback, submitAndClose } = useSheetSubmitFeedback(onDone);
  const benefits = resolveReferralBenefits(state);
  const pending = feedback.isPending;

  const create = () => {
    void submitAndClose({
      run: () => action.run(),
      resolve: (outcome) => {
        if (!outcome.ran) {
          return { tone: "warning", message: t`Referral code was not created. Please try again.` };
        }
        return outcome.result.status === "success"
          ? { tone: "success", message: t`Referral code created` }
          : { tone: "error", message: outcome.result.error };
      },
      resolveError: (error) => (error instanceof Error ? error.message : String(error)),
    });
  };

  if (confirming) {
    return (
      <View testID="create-code-confirm-sheet">
        <SheetHeader
          title={<Trans>Create referral code {code}?</Trans>}
          titleTestID="create-code-confirm-title"
          onBack={pending ? undefined : () => setConfirming(false)}
        />
        <View className="gap-3 px-5 pb-2">
          <Text className="font-normal text-body text-muted-foreground">
            {t`This cannot be changed or undone.`}
          </Text>
          <SubmitFeedbackNotice state={feedback.state} testID="create-code-feedback" />
          <Button
            testID="create-code-confirm"
            size="large"
            full
            disabled={action.disabled || pending}
            onPress={create}
          >
            {t`Confirm`}
          </Button>
        </View>
      </View>
    );
  }

  const joinLink = state.stage === "ready" ? joinLinkOf(state.code) : "";

  return (
    <View testID="create-code-sheet">
      <SheetHeader title={t`Create Code`} titleTestID="create-code-title" />
      <View className="gap-3 px-5 pb-2">
        {state.stage === "needToTrade" && (
          <Text
            testID="create-code-need-trade"
            className="font-normal text-body text-muted-foreground"
          >
            <Trans>
              You need to trade {formatReferralUsd(state.requiredVlm)} in volume to create a
              referral code.
            </Trans>
          </Text>
        )}

        {state.stage === "needToCreateCode" && (
          <>
            <Text className="font-normal text-body text-muted-foreground">
              {t`This referral code is permanent and unique to you. Choose wisely.`}
            </Text>
            <Field
              testID="create-code-input"
              label={t`Referral code`}
              value={code}
              onChangeText={onCodeInput}
              autoCapitalize="characters"
              autoCorrect={false}
            />
          </>
        )}

        {state.stage === "ready" && (
          <View className="gap-2">
            <Text
              testID="create-code-ready-code"
              className="text-body font-semibold text-foreground"
            >
              <Trans>Your code: {state.code}</Trans>
            </Text>
            <View className="flex-row items-center gap-2">
              <Text
                testID="create-code-join-link"
                selectable
                className="min-w-0 flex-1 font-mono text-label text-primary"
              >
                {joinLink}
              </Text>
              <Button
                testID="create-code-copy"
                size="regular"
                variant="secondary"
                // 原位反馈：sheet 开着时 toast 会排队到 sheet 关闭才出，复制当下看不到。
                accessibilityLabel={
                  isCopied(joinLink) ? t`Referral link copied` : t`Copy referral link`
                }
                onPress={() => copy(joinLink)}
              >
                {isCopied(joinLink) ? t`Copied` : t`Copy`}
              </Button>
            </View>
          </View>
        )}

        {state.stage !== "needToTrade" && (
          <Text
            testID="create-code-benefits"
            className="font-normal text-label text-muted-foreground"
          >
            <Trans>
              You earn {formatReferralPercent(benefits.referrerKeepPercent)}% of the fees paid by
              traders you refer, and they receive a{" "}
              {formatReferralPercent(benefits.referralDiscountPercent)}% fee discount.
            </Trans>
          </Text>
        )}

        {state.stage === "needToCreateCode" && (
          <Button
            testID="create-code-submit"
            size="large"
            full
            disabled={action.disabled}
            onPress={() => setConfirming(true)}
          >
            {t`Create`}
          </Button>
        )}
      </View>
    </View>
  );
}
