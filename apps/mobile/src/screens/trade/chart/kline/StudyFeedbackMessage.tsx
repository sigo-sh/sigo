import { Text } from "react-native";
import { Trans } from "@lingui/react/macro";

import type { ChartStudyFeedback } from "./chartStudyController";

interface StudyFeedbackMessageProps {
  readonly feedback: ChartStudyFeedback;
  readonly className: string;
}

export function StudyFeedbackMessage({ feedback, className }: StudyFeedbackMessageProps) {
  const message =
    feedback.operation === "add" ? (
      <Trans comment="Recoverable feedback after TradingView fails to create an indicator.">
        Couldn’t add {feedback.studyName}. Try again.
      </Trans>
    ) : (
      <Trans comment="Recoverable feedback after TradingView fails to remove an indicator.">
        Couldn’t remove {feedback.studyName}. Try again.
      </Trans>
    );

  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className={className}>
      {message}
    </Text>
  );
}
