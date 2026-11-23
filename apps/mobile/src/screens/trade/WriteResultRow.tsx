// 写结果行（ADR-0204 决策 4「表单内结果行」）：spot / outcome 下单票与平仓 / 反手 sheet 共用 ⇒ 区块根
// （`screens/trade/AGENTS.md` 判据 2）。配色只认 presenter 发布的 `severity`（toast 与结果行同一轴），
// 着色经 `toneClass` 单门。
import { Text } from "react-native";

import type { FeedbackSeverity } from "../../platform/feedback/feedback";
import { toneClass, type TextTone } from "../../ui";
import type { WriteNotice } from "./useWriteBlockNotice";

const TONE_OF_SEVERITY: Readonly<Record<FeedbackSeverity, TextTone>> = {
  success: "long",
  error: "short",
  warning: "warning",
  info: "info",
};

export function WriteResultRow({
  notice,
  testIDPrefix,
  className,
}: {
  readonly notice: WriteNotice | null;
  /** testID = `${testIDPrefix}-${severity}`。 */
  readonly testIDPrefix: string;
  /** 只收布局类（外边距 / 宽度）。 */
  readonly className?: string;
}) {
  if (notice === null) return null;
  return (
    <Text
      testID={`${testIDPrefix}-${notice.severity}`}
      accessibilityRole="alert"
      className={`text-caption ${toneClass(TONE_OF_SEVERITY[notice.severity])} ${className ?? ""}`}
    >
      {notice.message}
    </Text>
  );
}
