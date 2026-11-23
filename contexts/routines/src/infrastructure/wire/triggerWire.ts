// Routine 触发器 / 条件 / 命中的线上形状解码（SIGLA-1660 / 1661）：Routine 视图与线程确认卡、运行详情共用。纯函数、坏形状回 null——抛什么错由各端点模块定。
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import type { Condition } from "../../domain/value-objects/routine/condition";
import {
  GMAIL_AUTH_RESULTS,
  GMAIL_SYSTEM_LABELS,
  RESPONSE_STATUSES,
} from "../../domain/value-objects/routine/connectorFacts";
import {
  CALENDAR_ATTENDEE_FILTERS,
  CHECK_INTERVALS_MIN,
  CONDITION_KINDS,
  FUNDING_SIDES,
  MAX_CONDITIONS_PER_ROUTINE,
  SCHEDULE_CADENCES,
} from "../../domain/value-objects/routine/routineEnums";
import type {
  CalendarHitEvent,
  EmailHitMessage,
  RunHit,
} from "../../domain/value-objects/routine/runHit";
import type { ScheduleTrigger, Trigger } from "../../domain/value-objects/routine/trigger";

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isNullableStringList(value: unknown): value is readonly string[] | null {
  return (
    value === null || (Array.isArray(value) && value.every((item) => typeof item === "string"))
  );
}

/** 条件命中（SIGLA-1661）：缺省（旧版 Worker）/ null → null；带了但形状不对 → undefined（整条 Run 当坏形状）。 */
export function decodeHits(value: unknown): readonly RunHit[] | null | undefined {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) return undefined;
  const hits: RunHit[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !isCount(item["conditionIndex"]) ||
      !isOneOf(CONDITION_KINDS, item["kind"]) ||
      !isNullableString(item["coin"]) ||
      typeof item["observed"] !== "string" ||
      typeof item["threshold"] !== "string" ||
      typeof item["checkedAt"] !== "string" ||
      typeof item["dataTime"] !== "string"
    ) {
      return undefined;
    }
    const events = decodeHitEvents(item["events"]);
    if (events === undefined) return undefined;
    const emails = decodeHitEmails(item["emails"]);
    if (emails === undefined) return undefined;
    hits.push({
      conditionIndex: item["conditionIndex"],
      kind: item["kind"],
      coin: item["coin"],
      observed: item["observed"],
      threshold: item["threshold"],
      checkedAt: item["checkedAt"],
      dataTime: item["dataTime"],
      ...(events === null ? {} : { events }),
      ...(emails === null ? {} : { emails }),
    });
  }
  return hits;
}

/** 收到邮件命中的邮件（ADR-0297 §5）：缺省 → null；带了但形状不对 → undefined。 */
function decodeHitEmails(value: unknown): EmailHitMessage[] | null | undefined {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return undefined;
  const emails: EmailHitMessage[] = [];
  for (const item of value) {
    const labels = isRecord(item) ? item["labels"] : undefined;
    if (
      !isRecord(item) ||
      typeof item["messageId"] !== "string" ||
      typeof item["threadId"] !== "string" ||
      typeof item["date"] !== "string" ||
      !(item["from"] === undefined || typeof item["from"] === "string") ||
      !isOneOf(GMAIL_AUTH_RESULTS, item["dkim"]) ||
      !isOneOf(GMAIL_AUTH_RESULTS, item["spf"]) ||
      typeof item["dkimAligned"] !== "boolean" ||
      !Array.isArray(labels) ||
      !labels.every((label) => isOneOf(GMAIL_SYSTEM_LABELS, label))
    ) {
      return undefined;
    }
    emails.push({
      messageId: item["messageId"],
      threadId: item["threadId"],
      date: item["date"],
      ...(typeof item["from"] === "string" ? { from: item["from"] } : {}),
      dkim: item["dkim"],
      spf: item["spf"],
      dkimAligned: item["dkimAligned"],
      labels,
    });
  }
  return emails;
}

/** 日程临近命中的日程（ADR-0297 §5）：缺省 → null；带了但形状不对 → undefined。 */
function decodeHitEvents(value: unknown): CalendarHitEvent[] | null | undefined {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return undefined;
  const events: CalendarHitEvent[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item["start"] !== "string" ||
      typeof item["end"] !== "string" ||
      typeof item["allDay"] !== "boolean" ||
      typeof item["organizerIsSelf"] !== "boolean" ||
      !(item["selfResponse"] === null || isOneOf(RESPONSE_STATUSES, item["selfResponse"])) ||
      !isCount(item["attendeeCount"]) ||
      !(item["eventId"] === undefined || typeof item["eventId"] === "string") ||
      !(item["calendarId"] === undefined || typeof item["calendarId"] === "string")
    ) {
      return undefined;
    }
    events.push({
      start: item["start"],
      end: item["end"],
      allDay: item["allDay"],
      organizerIsSelf: item["organizerIsSelf"],
      selfResponse: item["selfResponse"],
      attendeeCount: item["attendeeCount"],
      ...(typeof item["eventId"] === "string" ? { eventId: item["eventId"] } : {}),
      ...(typeof item["calendarId"] === "string" ? { calendarId: item["calendarId"] } : {}),
    });
  }
  return events;
}

function isOneOfNumbers<T extends number>(values: readonly T[], value: unknown): value is T {
  return typeof value === "number" && (values as readonly number[]).includes(value);
}

function decodeScheduleTrigger(value: Record<string, unknown>): ScheduleTrigger | null {
  const weekday = value["weekday"];
  if (
    value["v"] !== 1 ||
    !isOneOf(SCHEDULE_CADENCES, value["cadence"]) ||
    typeof value["time"] !== "string" ||
    typeof value["tz"] !== "string" ||
    !(weekday === undefined || (typeof weekday === "number" && weekday >= 1 && weekday <= 7))
  ) {
    return null;
  }
  return {
    type: "schedule",
    v: 1,
    cadence: value["cadence"],
    time: value["time"],
    tz: value["tz"],
    ...(weekday === undefined ? {} : { weekday }),
  };
}

type Target<Wide extends string> =
  { readonly scope: "coin"; readonly coin: string } | { readonly scope: Wide };

function decodeTarget<Wide extends string>(value: unknown, wide: Wide): Target<Wide> | null {
  if (!isRecord(value)) return null;
  if (value["scope"] === "coin" && typeof value["coin"] === "string") {
    return { scope: "coin", coin: value["coin"] };
  }
  return value["scope"] === wide ? { scope: wide } : null;
}

/**
 * 一条条件按 kind 逐字段解码（表单要回填、卡片要逐条渲染）；数值只认字符串，范围 / 币种归服务端 zod 与 meta 校验。
 * 坏形状 → null（整条 Routine 当坏形状）。
 */
export function decodeCondition(value: unknown): Condition | null {
  if (!isRecord(value) || value["v"] !== 1) return null;
  switch (value["kind"]) {
    case "price_cross": {
      const direction = value["direction"];
      return typeof value["coin"] === "string" &&
        (direction === "above" || direction === "below") &&
        typeof value["price"] === "string"
        ? { kind: "price_cross", v: 1, coin: value["coin"], direction, price: value["price"] }
        : null;
    }
    case "liquidation_distance": {
      const target = decodeTarget(value["target"], "held");
      return target !== null && typeof value["thresholdPct"] === "string"
        ? { kind: "liquidation_distance", v: 1, target, thresholdPct: value["thresholdPct"] }
        : null;
    }
    case "margin_ratio":
      return typeof value["threshold"] === "string"
        ? { kind: "margin_ratio", v: 1, threshold: value["threshold"] }
        : null;
    case "funding_rate": {
      const target = decodeTarget(value["target"], "held");
      return target !== null &&
        isOneOf(FUNDING_SIDES, value["side"]) &&
        typeof value["hourlyRatePct"] === "string"
        ? {
            kind: "funding_rate",
            v: 1,
            target,
            side: value["side"],
            hourlyRatePct: value["hourlyRatePct"],
          }
        : null;
    }
    case "position_change": {
      const target = decodeTarget(value["target"], "all");
      const size = value["sizeChangePct"];
      if (target === null || !(size === undefined || typeof size === "string")) return null;
      return {
        kind: "position_change",
        v: 1,
        target,
        ...(size === undefined ? {} : { sizeChangePct: size }),
      };
    }
    case "calendar_upcoming": {
      const ids = value["calendarIds"];
      const lead = value["leadMin"];
      return typeof value["connectionId"] === "string" &&
        Array.isArray(ids) &&
        ids.length > 0 &&
        ids.every((id) => typeof id === "string") &&
        typeof lead === "number" &&
        Number.isInteger(lead) &&
        typeof value["acceptedOnly"] === "boolean" &&
        isOneOf(CALENDAR_ATTENDEE_FILTERS, value["attendees"]) &&
        typeof value["skipAllDay"] === "boolean"
        ? {
            kind: "calendar_upcoming",
            v: 1,
            connectionId: value["connectionId"],
            calendarIds: ids,
            leadMin: lead,
            acceptedOnly: value["acceptedOnly"],
            attendees: value["attendees"],
            skipAllDay: value["skipAllDay"],
          }
        : null;
    }
    case "email_received": {
      const senders = value["senders"];
      return typeof value["connectionId"] === "string" &&
        Array.isArray(senders) &&
        senders.length > 0 &&
        senders.every((sender) => typeof sender === "string") &&
        typeof value["requireDkimAligned"] === "boolean" &&
        typeof value["inboxOnly"] === "boolean"
        ? {
            kind: "email_received",
            v: 1,
            connectionId: value["connectionId"],
            senders,
            requireDkimAligned: value["requireDkimAligned"],
            inboxOnly: value["inboxOnly"],
          }
        : null;
    }
    default:
      return null;
  }
}

/** 触发器解码（Routine 视图与 `propose_routine` 确认卡共用）；坏形状 → null。 */
export function decodeTrigger(value: unknown): Trigger | null {
  if (!isRecord(value)) return null;
  if (value["type"] === "schedule") return decodeScheduleTrigger(value);
  if (value["type"] === "webhook") return value["v"] === 1 ? { type: "webhook", v: 1 } : null;
  const interval = value["intervalMin"];
  const raw = value["conditions"];
  if (
    value["type"] !== "condition" ||
    !isOneOfNumbers(CHECK_INTERVALS_MIN, interval) ||
    !Array.isArray(raw) ||
    raw.length < 1 ||
    raw.length > MAX_CONDITIONS_PER_ROUTINE
  ) {
    return null;
  }
  const conditions: Condition[] = [];
  for (const item of raw) {
    const condition = decodeCondition(item);
    if (condition === null) return null;
    conditions.push(condition);
  }
  return { type: "condition", v: 1, intervalMin: interval, conditions };
}
