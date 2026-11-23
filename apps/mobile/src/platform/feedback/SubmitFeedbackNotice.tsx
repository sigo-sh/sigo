// 写动作反馈的 sheet 内联渲染件（SIGLA-1044）——与 `useSubmitFeedback` 成对使用。
//
// pending 显示进行中文案，success / warning 显示落地文案（调用方不关 sheet 时也有可见确认），
// failure 显示错误摘要（经 `PresentationErrorText`，Display Verbose Errors 开时追加 allowlist 内的技术原因）；
// idle 不占位。色与读屏档对齐 toast 那份（`FeedbackToastBody`）：failure 用 assertive 打断，其余 polite。
import { Text, View } from "react-native";

import { Spinner } from "../../ui";
import { PresentationErrorText } from "../errors/PresentationErrorText";
import type { SubmitFeedbackState } from "./useSubmitFeedback";

interface SubmitFeedbackNoticeProps {
  readonly state: SubmitFeedbackState;
  /** 各态派生 `${testID}-pending|success|warning|failure`（同 `Toggle` 的后缀惯例）。 */
  readonly testID?: string;
}

const LANDED_TEXT_CLASS = {
  success: "text-long",
  warning: "text-primary",
} as const;

export function SubmitFeedbackNotice({
  state,
  testID = "submit-feedback",
}: SubmitFeedbackNoticeProps) {
  if (state.status === "idle") return null;

  if (state.status === "pending") {
    return (
      <View
        testID={`${testID}-pending`}
        accessibilityLiveRegion="polite"
        className="flex-row items-center justify-center gap-2 py-2"
      >
        <Spinner tone="neutral" />
        <Text className="text-muted-foreground text-body">{state.message}</Text>
      </View>
    );
  }

  if (state.status === "failure") {
    return (
      <View accessibilityRole="alert" accessibilityLiveRegion="assertive" className="py-2">
        <PresentationErrorText
          summary={state.message}
          cause={state.cause}
          testID={`${testID}-failure`}
          size="lg"
          centered
        />
      </View>
    );
  }

  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" className="py-2">
      <Text
        testID={`${testID}-${state.status}`}
        className={`${LANDED_TEXT_CLASS[state.status]} text-center text-body`}
      >
        {state.message}
      </Text>
    </View>
  );
}
