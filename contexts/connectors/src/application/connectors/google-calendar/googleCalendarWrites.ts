import { ConnectorToolError, type ServiceConnectorErrorCode } from "@sigla/agent-tooling";

import type {
  CalendarEventSnapshot,
  CalendarWriteAction,
  ExternalWriteFailure,
} from "../../../domain/connectors/externalWrite";
import {
  CreateEventInputSchema,
  DeleteEventInputSchema,
  GOOGLE_CALENDAR_TOOL_NAMES,
  InviteAttendeesInputSchema,
  UpdateEventInputSchema,
  type GoogleCalendarWriteToolName,
} from "../../../domain/connectors/google-calendar/googleCalendarTools";
import {
  deleteEvent,
  eventOwnership,
  eventSummary,
  getEventRaw,
  insertEvent,
  patchEvent,
  type CalendarApi,
  type CalendarWriteResponse,
} from "../../../infrastructure/connectors/google-calendar/googleCalendarApi";

// `google_calendar__*` 写 tool 的用例（SIGLA-2394，ADR-0291 §3.2）：建卡前的前置核验与事件快照、批准后的执行。前置只认「所有者是组织者」，
// 改 / 删另要「没有其他参会人」（有参会人的改动会通知别人 = 发出，ADR-0290 §2）——建卡与执行前各核一次（事件可能在等待期间被改）。

const ACTIONS: Readonly<Record<GoogleCalendarWriteToolName, CalendarWriteAction>> = {
  [GOOGLE_CALENDAR_TOOL_NAMES.createEvent]: "create",
  [GOOGLE_CALENDAR_TOOL_NAMES.updateEvent]: "update",
  [GOOGLE_CALENDAR_TOOL_NAMES.deleteEvent]: "delete",
  [GOOGLE_CALENDAR_TOOL_NAMES.inviteAttendees]: "invite",
};

export function calendarWriteAction(name: GoogleCalendarWriteToolName): CalendarWriteAction {
  return ACTIONS[name];
}

const SCHEMAS = {
  [GOOGLE_CALENDAR_TOOL_NAMES.createEvent]: CreateEventInputSchema,
  [GOOGLE_CALENDAR_TOOL_NAMES.updateEvent]: UpdateEventInputSchema,
  [GOOGLE_CALENDAR_TOOL_NAMES.deleteEvent]: DeleteEventInputSchema,
  [GOOGLE_CALENDAR_TOOL_NAMES.inviteAttendees]: InviteAttendeesInputSchema,
} as const;

/** 前置不满足：模型拿到可读的原因（改用 `invite_attendees` / 换个事件）。 */
class CalendarPreconditionError extends ConnectorToolError<ServiceConnectorErrorCode> {}

/** 改 / 删 / 邀请的前置核验，回事件快照（卡上「改的是哪一个」）。create 没有前置，回 null。 */
async function precondition(
  name: GoogleCalendarWriteToolName,
  args: Readonly<Record<string, unknown>>,
  api: CalendarApi,
): Promise<{
  readonly snapshot: CalendarEventSnapshot | null;
  readonly attendeeEmails: readonly string[];
}> {
  if (name === GOOGLE_CALENDAR_TOOL_NAMES.createEvent)
    return { snapshot: null, attendeeEmails: [] };
  const calendarId = String(args["calendarId"]);
  const eventId = String(args["eventId"]);
  const event = await getEventRaw(api, { calendarId, eventId });
  const ownership = eventOwnership(event);
  if (!ownership.organizerIsSelf) {
    throw new CalendarPreconditionError(
      "invalid_input",
      "the owner is not the organizer of this event, so it cannot be changed here",
    );
  }
  if (name !== GOOGLE_CALENDAR_TOOL_NAMES.inviteAttendees && ownership.otherAttendees.length > 0) {
    throw new CalendarPreconditionError(
      "invalid_input",
      "this event has other attendees, and changing it would notify them; it cannot be changed or deleted here. To add people use google_calendar__invite_attendees",
    );
  }
  if (name === GOOGLE_CALENDAR_TOOL_NAMES.inviteAttendees) {
    const already = new Set(ownership.otherAttendees);
    const invitees = (args["attendees"] as readonly string[]).filter(
      (email) => !already.has(email),
    );
    if (invitees.length === 0) {
      throw new CalendarPreconditionError(
        "invalid_input",
        "everyone listed is already invited to this event",
      );
    }
  }
  const summary = eventSummary(calendarId, event);
  return {
    snapshot: {
      title: event.summary ?? "",
      start: summary.start,
      end: summary.end,
      allDay: summary.allDay,
      otherAttendees: ownership.otherAttendees.length,
    },
    attendeeEmails: ownership.attendeeEmails,
  };
}

/** 入参按该 tool 的清单 schema 规范化；不过 → `invalid_input`（建卡）/ null（批准时的修改）。 */
export function parseCalendarWriteArgs(
  name: GoogleCalendarWriteToolName,
  input: unknown,
):
  | { readonly ok: true; readonly args: Record<string, unknown> }
  | {
      readonly ok: false;
      readonly message: string;
    } {
  const parsed = SCHEMAS[name].safeParse(input);
  if (parsed.success) return { ok: true, args: parsed.data };
  const issue = parsed.error.issues[0];
  return {
    ok: false,
    message:
      issue === undefined
        ? "invalid input"
        : `${issue.path.join(".") || "input"}: ${issue.message}`,
  };
}

/** 建卡前：前置核验 + 事件快照。失败抛 {@link ConnectorToolError}（作为 tool 结果回给模型）。 */
export async function prepareCalendarWrite(
  name: GoogleCalendarWriteToolName,
  args: Readonly<Record<string, unknown>>,
  api: CalendarApi,
): Promise<CalendarEventSnapshot | null> {
  return (await precondition(name, args, api)).snapshot;
}

/** 执行的结局：生效（对方对象 id）/ 确定没生效（什么都没改）/ 已发出但结果不明。 */
export type CalendarWriteOutcome =
  | { readonly kind: "applied"; readonly objectId: string }
  | {
      readonly kind: "rejected";
      readonly error: ExternalWriteFailure;
      readonly message: string;
    }
  | { readonly kind: "unresolved" };

/**
 * 批准后执行：重核前置（没过 = 确定没发出）→ `submit()`（执行账本置 submitted，此后结果不明即不重发）→ 发请求。`submit` 回 false =
 * 这次尝试已被别处推进，不发。新建事件的 id 由审批 id 派生（`idempotencyKey`，Google 撞 id 回 409 视为已建）。
 */
export async function executeCalendarWrite(
  name: GoogleCalendarWriteToolName,
  args: Readonly<Record<string, unknown>>,
  api: CalendarApi,
  context: { readonly idempotencyKey: string; readonly submit: () => boolean },
): Promise<CalendarWriteOutcome> {
  let existing: readonly string[];
  try {
    existing = (await precondition(name, args, api)).attendeeEmails;
  } catch (error) {
    if (error instanceof ConnectorToolError) {
      const known = error as ConnectorToolError<string>;
      return {
        kind: "rejected",
        error: rejectionOf(known),
        message: `Nothing was changed: ${known.message}.`,
      };
    }
    return { kind: "rejected", error: "connector_unavailable", message: "Nothing was changed." };
  }
  if (!context.submit()) return { kind: "unresolved" };
  let response: CalendarWriteResponse;
  try {
    response = await send(name, args, api, context.idempotencyKey, existing);
  } catch (error) {
    // 限速在本地令牌桶就挡下了（没发出）；401 两次 = 对方拒绝（没生效）。其余（5xx / 429 / 网络）结果不明。
    if (
      error instanceof ConnectorToolError &&
      (error.code === "connector_rate_limited" || error.code === "connection_unavailable")
    ) {
      return {
        kind: "rejected",
        error: error.code as ExternalWriteFailure,
        message: `Nothing was changed: ${(error as Error).message}.`,
      };
    }
    return { kind: "unresolved" };
  }
  if (response.status >= 200 && response.status < 300) {
    return {
      kind: "applied",
      objectId: response.eventId ?? (typeof args["eventId"] === "string" ? args["eventId"] : ""),
    };
  }
  // 新建撞了自己派生的 id：上一次尝试其实已经建好了（同一审批）。
  if (name === GOOGLE_CALENDAR_TOOL_NAMES.createEvent && response.status === 409) {
    return { kind: "applied", objectId: context.idempotencyKey };
  }
  if (response.status === 404 || response.status === 410) {
    return {
      kind: "rejected",
      error: "not_found",
      message: "Nothing was changed: the event no longer exists.",
    };
  }
  if (response.status === 403) {
    return {
      kind: "rejected",
      error: "needs_scope",
      message:
        "Nothing was changed: Google Calendar refused the write (permission). The owner may need to grant permission again.",
    };
  }
  return {
    kind: "rejected",
    error: "invalid_input",
    message: "Nothing was changed: Google Calendar rejected the request.",
  };
}

function rejectionOf(error: ConnectorToolError<string>): ExternalWriteFailure {
  if (error instanceof CalendarPreconditionError) return "not_allowed";
  if (error.code === "invalid_input" && /not found/.test(error.message)) return "not_found";
  switch (error.code) {
    case "connector_rate_limited":
    case "connection_unavailable":
    case "invalid_input":
      return error.code;
    default:
      return "connector_unavailable";
  }
}

function send(
  name: GoogleCalendarWriteToolName,
  args: Readonly<Record<string, unknown>>,
  api: CalendarApi,
  idempotencyKey: string,
  existingAttendees: readonly string[],
): Promise<CalendarWriteResponse> {
  const text = (key: string) => (typeof args[key] === "string" ? args[key] : undefined);
  const calendarId = String(args["calendarId"]);
  const optional = (key: string) => {
    const value = text(key);
    return value === undefined ? {} : { [key]: value };
  };
  switch (name) {
    case GOOGLE_CALENDAR_TOOL_NAMES.createEvent:
      return insertEvent(api, {
        calendarId,
        eventId: idempotencyKey,
        title: String(args["title"]),
        start: String(args["start"]),
        end: String(args["end"]),
        ...optional("description"),
        ...optional("location"),
      });
    case GOOGLE_CALENDAR_TOOL_NAMES.updateEvent:
      return patchEvent(api, {
        calendarId,
        eventId: String(args["eventId"]),
        ...optional("title"),
        ...optional("start"),
        ...optional("end"),
        ...optional("description"),
        ...optional("location"),
        sendUpdates: "none",
      });
    case GOOGLE_CALENDAR_TOOL_NAMES.deleteEvent:
      return deleteEvent(api, { calendarId, eventId: String(args["eventId"]) });
    case GOOGLE_CALENDAR_TOOL_NAMES.inviteAttendees: {
      const invitees = args["attendees"] as readonly string[];
      const known = new Set(existingAttendees.map((email) => email.toLowerCase()));
      return patchEvent(api, {
        calendarId,
        eventId: String(args["eventId"]),
        attendees: [
          ...existingAttendees.map((email) => ({ email })),
          ...invitees.filter((email) => !known.has(email)).map((email) => ({ email })),
        ],
        sendUpdates: "all",
      });
    }
  }
}

/**
 * 新建事件的 Google id（幂等键，ADR-0290 §5「对方提供幂等键的就用审批 id 派生」）：SHA-256(审批 id) 的 hex——hex 字符是 base32hex
 *（0-9a-v）的子集，64 位在 5–1024 之内。
 */
export async function calendarEventIdOf(approvalId: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`sigla-bot:google-calendar-event:${approvalId}`),
    ),
  );
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * 惰性内容检查的写入内容（ADR-0292 §6，按清单 schema）：建 / 改事件里会显示在日历上的文本字段——标题、备注、地点。删除与邀请不写内容。
 * Google 会把备注里的 HTML 渲染出来（含图片），故备注按原样交检查。
 */
export function calendarWritePayloadTexts(
  name: GoogleCalendarWriteToolName,
  args: Readonly<Record<string, unknown>>,
): string[] {
  if (
    name !== GOOGLE_CALENDAR_TOOL_NAMES.createEvent &&
    name !== GOOGLE_CALENDAR_TOOL_NAMES.updateEvent
  ) {
    return [];
  }
  return ["title", "description", "location"].flatMap((key) => {
    const value = args[key];
    return typeof value === "string" && value !== "" ? [value] : [];
  });
}

/**
 * 写入目标是不是所有者独占的空间：只认主日历（`primary` 或所有者本人邮箱这个 id）。其余日历（共享日历、所有者有写权限的别人的日历）上的
 * 事件别人可能看得到——按发出对待，不自动执行（SIGLA-2394 遗留风险，ADR-0292 §6「会让别人看到，按发出」）。
 */
export function calendarWriteIsOwnSpace(
  args: Readonly<Record<string, unknown>>,
  externalAccount: string | null,
): boolean {
  const calendarId = args["calendarId"];
  if (calendarId === "primary") return true;
  return (
    typeof calendarId === "string" &&
    externalAccount !== null &&
    calendarId.toLowerCase() === externalAccount.toLowerCase()
  );
}

/** 发出类的收件人（「新收件人」警示，ADR-0292 §5）：邀请的参会人。 */
export function calendarWriteRecipients(
  name: GoogleCalendarWriteToolName,
  args: Readonly<Record<string, unknown>>,
): string[] {
  if (name !== GOOGLE_CALENDAR_TOOL_NAMES.inviteAttendees) return [];
  const attendees = args["attendees"];
  return Array.isArray(attendees)
    ? attendees.filter((value): value is string => typeof value === "string")
    : [];
}
