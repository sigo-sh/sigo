// Routine 表单的条件触发器（SIGLA-1661）：表单态 ↔ `ConditionTrigger` 的纯换算 + 本地校验。规则与服务端 zod 同口径
//（价格 > 0、强平距离 ∈ (0, 100)、保证金率 ∈ (0, 1]、|funding| ≤ 4%/h、条件 1~5 条、间隔四档）；币种是否存在且在主 DEX
// 由服务端用当次 meta 校验（`unknown_coin`）。数值一律十进制字符串，比较走 BigNumber。
import { safeBN } from "@sigla/shared-kernel/server";

import type { Condition, ConditionKind } from "../../value-objects/routine/condition";
import {
  CALENDAR_ID_PATTERN,
  type ConnectorChoice,
} from "../../value-objects/routine/connectorFacts";
import {
  EMAIL_SENDER_PATTERN,
  MAX_CALENDAR_LEAD_MIN,
  MAX_CALENDARS_PER_CONDITION,
  MAX_CONDITIONS_PER_ROUTINE,
  MAX_EMAIL_SENDERS,
  MAX_FUNDING_HOURLY_PCT,
  type CALENDAR_ATTENDEE_FILTERS,
  type CHECK_INTERVALS_MIN,
} from "../../value-objects/routine/routineEnums";
import type { ConditionTrigger } from "../../value-objects/routine/trigger";

export type FundingSide = Extract<Condition, { kind: "funding_rate" }>["side"];

export type CheckInterval = (typeof CHECK_INTERVALS_MIN)[number];

export type CalendarAttendeeFilter = (typeof CALENDAR_ATTENDEE_FILTERS)[number];

/** 一条条件的表单态：各 kind 的参数摊平在一起，切 kind 时不丢已填的值。 */
export interface ConditionDraft {
  readonly kind: ConditionKind;
  readonly coin: string;
  readonly direction: "above" | "below";
  readonly price: string;
  /** 强平距离 / funding：`coin` 或 `held`；仓位异动：`coin` 或 `all`。 */
  readonly scope: "coin" | "held" | "all";
  readonly thresholdPct: string;
  readonly marginThreshold: string;
  readonly side: FundingSide;
  readonly hourlyRatePct: string;
  /** 仓位异动的可选同向增减阈值；空 = 只看开 / 平 / 反手。 */
  readonly sizeChangePct: string;
  /** 日程临近（ADR-0297 §3）：引用的 Google Calendar 连接 id；空 = 还没选。 */
  readonly connectionId: string;
  /** 日程临近：日历 id，逗号 / 空白分隔，1~5 个（缺省 `primary`）。 */
  readonly calendarIds: string;
  /** 日程临近：提前量（分钟，整数，≥ 检查间隔、≤ 1440）。 */
  readonly leadMin: string;
  readonly acceptedOnly: boolean;
  readonly attendees: CalendarAttendeeFilter;
  readonly skipAllDay: boolean;
  /** 收到邮件（ADR-0297 §4）：发件人白名单，邮箱或域名，逗号 / 空白分隔，1~20 项。 */
  readonly senders: string;
  /** 收到邮件：要求 DKIM 通过且与发件域对齐（默认开）。 */
  readonly requireDkimAligned: boolean;
  /** 收到邮件：只看收件箱（默认开）。 */
  readonly inboxOnly: boolean;
}

export interface ConditionTriggerDraft {
  readonly intervalMin: CheckInterval;
  readonly conditions: readonly ConditionDraft[];
}

/** 各 kind 的缺省参数（与风控巡检模板同一组默认值）。 */
export function defaultConditionDraft(kind: ConditionKind = "price_cross"): ConditionDraft {
  return {
    kind,
    coin: "BTC",
    direction: "above",
    price: "",
    scope: kind === "position_change" ? "all" : kind === "price_cross" ? "coin" : "held",
    thresholdPct: "10",
    marginThreshold: "0.8",
    side: "adverse",
    hourlyRatePct: "0.01",
    sizeChangePct: "",
    connectionId: "",
    calendarIds: "primary",
    leadMin: "15",
    acceptedOnly: true,
    attendees: "any",
    skipAllDay: true,
    senders: "",
    requireDkimAligned: true,
    inboxOnly: true,
  };
}

/** 切 kind：保留已填的参数，只把范围换成该 kind 收的那几种。 */
export function withKind(draft: ConditionDraft, kind: ConditionKind): ConditionDraft {
  const scope =
    kind === "position_change"
      ? draft.scope === "coin"
        ? "coin"
        : "all"
      : draft.scope === "all"
        ? "held"
        : draft.scope;
  return { ...draft, kind, scope };
}

export function defaultConditionTriggerDraft(): ConditionTriggerDraft {
  return { intervalMin: 15, conditions: [defaultConditionDraft()] };
}

export function draftOfCondition(condition: Condition): ConditionDraft {
  const base = defaultConditionDraft(condition.kind);
  switch (condition.kind) {
    case "price_cross":
      return {
        ...base,
        coin: condition.coin,
        direction: condition.direction,
        price: condition.price,
        scope: "coin",
      };
    case "liquidation_distance":
      return {
        ...base,
        scope: condition.target.scope,
        coin: condition.target.scope === "coin" ? condition.target.coin : base.coin,
        thresholdPct: condition.thresholdPct,
      };
    case "margin_ratio":
      return { ...base, marginThreshold: condition.threshold };
    case "funding_rate":
      return {
        ...base,
        scope: condition.target.scope,
        coin: condition.target.scope === "coin" ? condition.target.coin : base.coin,
        side: condition.side,
        hourlyRatePct: condition.hourlyRatePct,
      };
    case "position_change":
      return {
        ...base,
        scope: condition.target.scope,
        coin: condition.target.scope === "coin" ? condition.target.coin : base.coin,
        sizeChangePct: condition.sizeChangePct ?? "",
      };
    case "calendar_upcoming":
      return {
        ...base,
        connectionId: condition.connectionId,
        calendarIds: condition.calendarIds.join(", "),
        leadMin: String(condition.leadMin),
        acceptedOnly: condition.acceptedOnly,
        attendees: condition.attendees,
        skipAllDay: condition.skipAllDay,
      };
    case "email_received":
      return {
        ...base,
        connectionId: condition.connectionId,
        senders: condition.senders.join(", "),
        requireDkimAligned: condition.requireDkimAligned,
        inboxOnly: condition.inboxOnly,
      };
  }
}

export function draftOfConditionTrigger(trigger: ConditionTrigger): ConditionTriggerDraft {
  return { intervalMin: trigger.intervalMin, conditions: trigger.conditions.map(draftOfCondition) };
}

/** 规范十进制（无指数 / 前导 + / 多余前导 0），与服务端 `DecimalStringSchema` 同一条规则。 */
const DECIMAL_PATTERN = /^(0|[1-9]\d*)(\.\d+)?$/;

/** 规范化输入：去空白、全角句点 / 逗号小数点改成 `.`。 */
export function normalizeDecimalInput(value: string): string {
  return value.trim().replace(/[。，,]/g, ".");
}

function decimalIn(
  value: string,
  bounds: { readonly gt: string; readonly lt?: string; readonly lte?: string },
): string | null {
  const text = normalizeDecimalInput(value);
  if (!DECIMAL_PATTERN.test(text)) return null;
  const n = safeBN(text);
  if (!n.gt(bounds.gt)) return null;
  if (bounds.lt !== undefined && !n.lt(bounds.lt)) return null;
  if (bounds.lte !== undefined && !n.lte(bounds.lte)) return null;
  return text;
}

/** 币名长度上限（与服务端 `CoinSchema` 同口径）。 */
export const MAX_COIN_LENGTH = 32;

function coinOf(value: string): string | null {
  const coin = value.trim();
  return coin.length > 0 && coin.length <= MAX_COIN_LENGTH ? coin : null;
}

/** 草稿 → 条件；有一项不合规 → null（提交键置灰，不猜）。 */
export function conditionOf(draft: ConditionDraft): Condition | null {
  switch (draft.kind) {
    case "price_cross": {
      const coin = coinOf(draft.coin);
      const price = decimalIn(draft.price, { gt: "0" });
      return coin === null || price === null
        ? null
        : { kind: "price_cross", v: 1, coin, direction: draft.direction, price };
    }
    case "liquidation_distance": {
      const target = targetOf(draft, "held");
      const thresholdPct = decimalIn(draft.thresholdPct, { gt: "0", lt: "100" });
      return target === null || thresholdPct === null
        ? null
        : { kind: "liquidation_distance", v: 1, target, thresholdPct };
    }
    case "margin_ratio": {
      const threshold = decimalIn(draft.marginThreshold, { gt: "0", lte: "1" });
      return threshold === null ? null : { kind: "margin_ratio", v: 1, threshold };
    }
    case "funding_rate": {
      const target = targetOf(draft, "held");
      const hourlyRatePct = decimalIn(draft.hourlyRatePct, {
        gt: "0",
        lte: MAX_FUNDING_HOURLY_PCT,
      });
      return target === null || hourlyRatePct === null
        ? null
        : { kind: "funding_rate", v: 1, target, side: draft.side, hourlyRatePct };
    }
    case "position_change": {
      const target = targetOf(draft, "all");
      if (target === null) return null;
      if (draft.sizeChangePct.trim() === "") return { kind: "position_change", v: 1, target };
      const sizeChangePct = decimalIn(draft.sizeChangePct, { gt: "0" });
      return sizeChangePct === null
        ? null
        : { kind: "position_change", v: 1, target, sizeChangePct };
    }
    case "calendar_upcoming": {
      const calendarIds = calendarIdsOf(draft.calendarIds);
      const leadMin = leadMinOf(draft.leadMin);
      if (
        !CONNECTION_ID_PATTERN.test(draft.connectionId) ||
        calendarIds === null ||
        leadMin === null
      ) {
        return null;
      }
      return {
        kind: "calendar_upcoming",
        v: 1,
        connectionId: draft.connectionId,
        calendarIds,
        leadMin,
        acceptedOnly: draft.acceptedOnly,
        attendees: draft.attendees,
        skipAllDay: draft.skipAllDay,
      };
    }
    case "email_received": {
      const senders = emailSendersOf(draft.senders);
      if (!CONNECTION_ID_PATTERN.test(draft.connectionId) || senders === null) return null;
      return {
        kind: "email_received",
        v: 1,
        connectionId: draft.connectionId,
        senders,
        requireDkimAligned: draft.requireDkimAligned,
        inboxOnly: draft.inboxOnly,
      };
    }
  }
}

/**
 * 日程临近条件可选的连接（ADR-0297 §1）：Google Calendar、没断开、对这个 bot 至少只读。服务端写入时同口径再核（`connection_unavailable`）。
 */
export function calendarConditionConnections<T extends ConnectorChoice>(
  connections: readonly T[],
  botId: string,
): T[] {
  return connections.filter(
    (connection) =>
      connection.connectorId === "google_calendar" &&
      connection.status !== "disconnected" &&
      connection.grants.some((grant) => grant.botId === botId && grant.level !== "off"),
  );
}

/**
 * 收到邮件条件可选的连接（ADR-0297 §1 / §4）：Gmail、没断开、对这个 bot 至少只读。Gmail 发布闸关着时调用方连条件种类都不给选（目录里没有
 * Gmail）；服务端写入时同口径再核（`connection_unavailable`）。
 */
export function emailConditionConnections<T extends ConnectorChoice>(
  connections: readonly T[],
  botId: string,
): T[] {
  return connections.filter(
    (connection) =>
      connection.connectorId === "gmail" &&
      connection.status !== "disconnected" &&
      connection.grants.some((grant) => grant.botId === botId && grant.level !== "off"),
  );
}

/** 发件人白名单：逗号 / 分号 / 空白分隔，去空项、转小写、去掉域名项前的 `@`；1~20 项、各自合规、不重复，否则 null。 */
export function emailSendersOf(value: string): string[] | null {
  const items = value
    .split(/[,，;；\s]+/)
    .map((item) => item.trim().toLowerCase().replace(/^@/, ""))
    .filter((item) => item.length > 0);
  if (items.length < 1 || items.length > MAX_EMAIL_SENDERS) return null;
  if (new Set(items).size !== items.length) return null;
  return items.every((item) => EMAIL_SENDER_PATTERN.test(item)) ? items : null;
}

/** 连接 id（所有者 DO 的 UUID，与服务端 `ConditionConnectionIdSchema` 同口径）。 */
const CONNECTION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 日历 id 列表：逗号 / 空白分隔，去空项；1~5 个、各自合规、不重复，否则 null。 */
export function calendarIdsOf(value: string): string[] | null {
  const ids = value
    .split(/[,，\s]+/)
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  if (ids.length < 1 || ids.length > MAX_CALENDARS_PER_CONDITION) return null;
  if (new Set(ids).size !== ids.length) return null;
  return ids.every((id) => CALENDAR_ID_PATTERN.test(id)) ? ids : null;
}

/** 提前量下限（分钟）= 最小检查间隔；与检查间隔的比较在 `conditionTriggerOf`。 */
const MIN_CALENDAR_LEAD_MIN = 5;

function leadMinOf(value: string): number | null {
  const text = value.trim();
  if (!/^[1-9]\d{0,3}$/.test(text)) return null;
  const minutes = Number.parseInt(text, 10);
  return minutes >= MIN_CALENDAR_LEAD_MIN && minutes <= MAX_CALENDAR_LEAD_MIN ? minutes : null;
}

function targetOf<Wide extends "held" | "all">(
  draft: ConditionDraft,
  wide: Wide,
): { readonly scope: "coin"; readonly coin: string } | { readonly scope: Wide } | null {
  if (draft.scope !== "coin") return { scope: wide };
  const coin = coinOf(draft.coin);
  return coin === null ? null : { scope: "coin", coin };
}

/** 草稿 → 条件触发器；条件数不在 1~5 或任一条不合规 → null。 */
export function conditionTriggerOf(draft: ConditionTriggerDraft): ConditionTrigger | null {
  if (draft.conditions.length < 1 || draft.conditions.length > MAX_CONDITIONS_PER_ROUTINE) {
    return null;
  }
  const conditions: Condition[] = [];
  for (const item of draft.conditions) {
    const condition = conditionOf(item);
    if (condition === null) return null;
    // 提前量不小于检查间隔（ADR-0297 §3），与服务端触发器级校验同口径
    if (condition.kind === "calendar_upcoming" && condition.leadMin < draft.intervalMin)
      return null;
    conditions.push(condition);
  }
  return { type: "condition", v: 1, intervalMin: draft.intervalMin, conditions };
}
