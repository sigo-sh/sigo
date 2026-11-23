import type { ConditionKind } from "./condition";
import type { CalendarHitEvent, EmailHitMessage, RunHit } from "./runHit";

// 条件命中交给模型的那段输入（SIGLA-1644「模型以 routine 来源输入消息收到 hits 写解读」）：结构化 hits 逐条照抄成一段
// 固定格式的英文（平台文字，不进职能说明）。数值原样照抄 `RunHit`，不在这里换算；单位按 kind 写明，免得模型把 10 当 0.1。

const KIND_LINES: Readonly<Record<ConditionKind, (hit: RunHit) => string>> = {
  price_cross: (hit) =>
    `price cross on ${hit.coin ?? "?"}: since the previous check the 1m candles reached ${hit.observed} against the level ${hit.threshold}`,
  liquidation_distance: (hit) =>
    `liquidation distance on ${hit.coin ?? "?"}: ${hit.observed}% from liquidation, threshold ${hit.threshold}%`,
  margin_ratio: (hit) =>
    `account margin ratio: ${hit.observed}, threshold ${hit.threshold} (1 = liquidation)`,
  funding_rate: (hit) =>
    `funding on ${hit.coin ?? "?"}: ${hit.observed}%/h against the watched side, threshold ${hit.threshold}%/h`,
  position_change: (hit) =>
    `position change on ${hit.coin ?? "?"}: size (szi) is now ${hit.observed}, was ${hit.threshold} at the previous check`,
  calendar_upcoming: (hit) =>
    `upcoming calendar events: ${hit.observed} event(s) start within the next ${hit.threshold} minutes (titles and details are not included; read them with the calendar tools only if needed)`,
  email_received: (hit) =>
    `new email from the watched senders: ${hit.observed} message(s) since the previous check (subjects and bodies are not included; read a thread with the Gmail tools only if needed)`,
};

/** 日程临近命中的逐个日程：只有 (a)(b) 字段（ADR-0297 §5），没有标题。 */
function eventLine(event: CalendarHitEvent): string {
  const parts = [
    `starts ${event.start}`,
    `ends ${event.end}`,
    ...(event.allDay ? ["all-day"] : []),
    event.organizerIsSelf ? "you organize it" : `your response: ${event.selfResponse ?? "none"}`,
    `${String(event.attendeeCount)} attendee(s)`,
    ...(event.calendarId === undefined ? [] : [`calendarId ${event.calendarId}`]),
    ...(event.eventId === undefined ? [] : [`eventId ${event.eventId}`]),
  ];
  return `  - ${parts.join(", ")}`;
}

/** 收到邮件命中的逐封邮件：只有 (a)(b) 字段（ADR-0297 §5），没有主题与正文。 */
function emailLine(email: EmailHitMessage): string {
  const parts = [
    `received ${email.date}`,
    ...(email.from === undefined ? [] : [`from ${email.from}`]),
    `DKIM ${email.dkim}${email.dkimAligned ? " (aligned with the sender domain)" : ""}`,
    `SPF ${email.spf}`,
    ...(email.labels.length === 0 ? [] : [`labels ${email.labels.join(" ")}`]),
    `threadId ${email.threadId}`,
    `messageId ${email.messageId}`,
  ];
  return `  - ${parts.join(", ")}`;
}

/** hits → 模型输入的第二段文字（第一段是 Routine 的 task）。 */
export function describeRoutineHits(hits: readonly RunHit[]): string {
  return [
    "Conditions that fired at this check (numbers are exact; quote them, do not recompute):",
    ...hits.flatMap((hit) => [
      `- #${String(hit.conditionIndex + 1)} ${KIND_LINES[hit.kind](hit)} (checked ${hit.checkedAt}, data as of ${hit.dataTime})`,
      ...(hit.events ?? []).map(eventLine),
      ...(hit.emails ?? []).map(emailLine),
    ]),
  ].join("\n");
}
