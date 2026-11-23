// toast 时长按文案长度分档（G5，SIGLA-623）——短文案维持旧 2.2s 不变，长文案（拒单原因带 HL 原文）
// 延到 4.5s。纯函数、零 React，可单测。
export const SHORT_FEEDBACK_DURATION_MS = 2200;
export const LONG_FEEDBACK_DURATION_MS = 4500;
/** 超过该字符数视为长文案。拒单原因类（`formatRejectMessage` 带 HL 原文）一般远超它。 */
export const LONG_MESSAGE_LENGTH_THRESHOLD = 60;

export function toastDurationForMessage(message: string): number {
  return message.length > LONG_MESSAGE_LENGTH_THRESHOLD
    ? LONG_FEEDBACK_DURATION_MS
    : SHORT_FEEDBACK_DURATION_MS;
}
