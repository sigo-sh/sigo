// Enter Code sheet（SIGLA-1390）—— 同 web `EnterCodeDialog`：三态由读模型 `overview.enterCode` 给出，壳不裸算。
// enterable → 输入框（只收字母数字、自动大写、≤20）+ Enter，提交 `setReferrer`；bound → 只读显示所用 code；
// volumeLocked → `cumVlm > $10,000` 文案、无输入框。写动作经 `useEnterCodeAction`（TradingWriteAction）。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useEnterCodeAction,
  useReferral,
  useReferralCodeInput,
  type EnterCodeAvailability,
} from "@sigla/referrals";

import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { SubmitFeedbackNotice } from "../../platform/feedback/SubmitFeedbackNotice";
import { useSheetSubmitFeedback } from "../../platform/feedback/useSheetSubmitFeedback";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { Button, Field, SheetHeader } from "../../ui";
import { useSetReferrerErrorText } from "./referralCopy";

/**
 * `initial` 是开 sheet 那一刻的快照；sheet 开着时读模型刷新（回读 / WS）以活数据为准，免得按陈旧三态放行。
 * `onDone` = 提交成功后关掉宿主 sheet（宿主是 Referrals 屏自持的原生 sheet）。
 */
export function EnterCodeSheet({
  initial,
  onDone,
}: {
  readonly initial: EnterCodeAvailability;
  readonly onDone: () => void;
}) {
  const { t } = useLingui();
  const live = useReferral(useAuthedAddress(), useScreenDemand()).data;
  const availability = live?.enterCode ?? initial;
  const [code, onCodeInput] = useReferralCodeInput();
  const action = useEnterCodeAction({ code, availability });
  const { feedback, submitAndClose } = useSheetSubmitFeedback(onDone);
  const errorText = useSetReferrerErrorText();
  const pending = feedback.isPending;

  const submit = () => {
    void submitAndClose({
      run: () => action.run(),
      resolve: (outcome) => {
        if (!outcome.ran) {
          // 门 / 裁决在确认后翻转：门 UI 已由 run 拉起，这里只告知没提交。
          return {
            tone: "warning",
            message: t`Referral code was not submitted. Please try again.`,
          };
        }
        return outcome.result.status === "success"
          ? { tone: "success", message: t`Referral code entered` }
          : { tone: "error", message: errorText(outcome.result.error) };
      },
      resolveError: (error) => (error instanceof Error ? error.message : String(error)),
    });
  };

  return (
    <View testID="enter-code-sheet">
      <SheetHeader title={t`Enter Code`} titleTestID="enter-code-title" />
      <View className="gap-3 px-5 pb-2">
        {availability.kind === "bound" && (
          <Text testID="enter-code-bound" className="font-normal text-body text-muted-foreground">
            <Trans>You are using code {availability.code}.</Trans>
          </Text>
        )}
        {availability.kind === "volumeLocked" && (
          <Text testID="enter-code-locked" className="font-normal text-body text-muted-foreground">
            {t`You cannot enter a code after >$10,000 in volume.`}
          </Text>
        )}
        {availability.kind === "enterable" && (
          <Field
            testID="enter-code-input"
            label={t`Referral code`}
            value={code}
            onChangeText={(next) => {
              onCodeInput(next);
              feedback.reset();
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!pending}
          />
        )}
        <SubmitFeedbackNotice state={feedback.state} testID="enter-code-feedback" />
        <Button
          testID="enter-code-submit"
          size="large"
          full
          disabled={availability.kind !== "enterable" || action.disabled || pending}
          onPress={submit}
        >
          {t`Enter`}
        </Button>
      </View>
    </View>
  );
}
