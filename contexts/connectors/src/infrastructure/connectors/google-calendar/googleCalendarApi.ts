import { z } from "zod";

import { ConnectorToolError, type ServiceConnectorErrorCode } from "@sigla/agent-tooling";

import type { ConnectorHttp } from "../../../application/connectors/connectorHttp";
import {
  CALENDAR_LIST_MAX,
  RESPONSE_STATUSES,
} from "../../../domain/connectors/google-calendar/googleCalendarTools";

// Calendar API v3 的防腐层（SIGLA-2391，ADR-0288 §12）：wire 解码 + 映射到 tool 出参的 body（还没过外壳与信任分级）。宽松解码——
// Google 加字段不该让 tool 失败；必需字段缺了算上游形状漂移（`connector_unavailable`）。
// 判官：https://developers.google.com/workspace/calendar/api/v3/reference/events ·
// https://developers.google.com/workspace/calendar/api/v3/reference/calendarList

const EventTimeWire = z.looseObject({
  dateTime: z.string().optional(),
  date: z.string().optional(),
  timeZone: z.string().optional(),
});

const AttendeeWire = z.looseObject({
  email: z.string().optional(),
  displayName: z.string().optional(),
  responseStatus: z.enum(RESPONSE_STATUSES).optional(),
  organizer: z.boolean().optional(),
  self: z.boolean().optional(),
  optional: z.boolean().optional(),
  resource: z.boolean().optional(),
});

const EventWire = z.looseObject({
  id: z.string(),
  status: z.enum(["confirmed", "tentative", "cancelled"]).optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  start: EventTimeWire.optional(),
  end: EventTimeWire.optional(),
  transparency: z.enum(["opaque", "transparent"]).optional(),
  organizer: z
    .looseObject({ email: z.string().optional(), self: z.boolean().optional() })
    .optional(),
  attendees: z.array(AttendeeWire).optional(),
  hangoutLink: z.string().optional(),
  conferenceData: z
    .looseObject({
      entryPoints: z
        .array(z.looseObject({ entryPointType: z.string().optional(), uri: z.string().optional() }))
        .optional(),
    })
    .optional(),
  recurringEventId: z.string().optional(),
  recurrence: z.array(z.string()).optional(),
  updated: z.string().optional(),
});
type EventWire = z.output<typeof EventWire>;

const EventsWire = z.looseObject({
  items: z.array(EventWire).default([]),
  timeZone: z.string().optional(),
  nextPageToken: z.string().optional(),
});

const CalendarListWire = z.looseObject({
  items: z
    .array(
      z.looseObject({
        id: z.string(),
        summary: z.string().optional(),
        summaryOverride: z.string().optional(),
        primary: z.boolean().optional(),
        accessRole: z.enum(["freeBusyReader", "reader", "writer", "owner"]),
        timeZone: z.string().optional(),
      }),
    )
    .default([]),
});

function fail(code: ServiceConnectorErrorCode, message: string) {
  return new ConnectorToolError<ServiceConnectorErrorCode>(code, message);
}

/** Calendar 的 4xx 映射：404 / 410 = 对象不存在；403 = 权限或配额（Google 用 403 回限流）。 */
function rejectStatus(status: number, what: string): never {
  if (status === 404 || status === 410) throw fail("invalid_input", `${what} was not found`);
  if (status === 403) {
    throw fail(
      "connector_unavailable",
      "Google Calendar refused the request (permission or quota)",
    );
  }
  throw fail("invalid_input", `Google Calendar rejected the request for ${what}`);
}

function parse<T extends z.ZodType>(schema: T, json: unknown): z.output<T> {
  const parsed = schema.safeParse(json);
  if (!parsed.success)
    throw fail("connector_unavailable", "the Google Calendar response could not be read");
  return parsed.data;
}

function calendarPath(apiBaseUrl: string, path: string): string {
  return `${apiBaseUrl}/calendar/v3${path}`;
}

export interface CalendarApi {
  readonly http: ConnectorHttp;
  readonly apiBaseUrl: string;
  readonly signal?: AbortSignal;
}

export async function listCalendars(api: CalendarApi) {
  const url = new URL(calendarPath(api.apiBaseUrl, "/users/me/calendarList"));
  url.searchParams.set("maxResults", String(CALENDAR_LIST_MAX));
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status !== 200) rejectStatus(response.status, "the calendar list");
  const wire = parse(CalendarListWire, response.json);
  return wire.items.map((item) => ({
    calendarId: item.id,
    name: item.summaryOverride ?? item.summary ?? "",
    primary: item.primary === true,
    accessRole: item.accessRole,
    timeZone: item.timeZone ?? null,
  }));
}

export async function listEventsRaw(
  api: CalendarApi,
  input: {
    readonly calendarId: string;
    readonly timeMin: string;
    readonly timeMax: string;
    readonly query?: string;
    readonly limit: number;
  },
): Promise<{
  readonly events: readonly EventWire[];
  readonly timeZone: string | null;
  readonly more: boolean;
}> {
  const url = new URL(
    calendarPath(api.apiBaseUrl, `/calendars/${encodeURIComponent(input.calendarId)}/events`),
  );
  url.searchParams.set("timeMin", input.timeMin);
  url.searchParams.set("timeMax", input.timeMax);
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("maxResults", String(input.limit));
  if (input.query !== undefined) url.searchParams.set("q", input.query);
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status !== 200) rejectStatus(response.status, "that calendar");
  const wire = parse(EventsWire, response.json);
  return {
    events: wire.items,
    timeZone: wire.timeZone ?? null,
    more: wire.nextPageToken !== undefined,
  };
}

export async function getEventRaw(
  api: CalendarApi,
  input: { readonly calendarId: string; readonly eventId: string },
): Promise<EventWire> {
  const url = calendarPath(
    api.apiBaseUrl,
    `/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(input.eventId)}`,
  );
  const response = await api.http.request({ method: "GET", url, ...signalOf(api) });
  if (response.status !== 200) rejectStatus(response.status, "that event");
  return parse(EventWire, response.json);
}

function signalOf(api: CalendarApi) {
  return api.signal === undefined ? {} : { signal: api.signal };
}

// ── wire → body ──────────────────────────────────────────────────────────────

export function eventSummary(calendarId: string, event: EventWire) {
  const start = timeOf(event.start);
  const end = timeOf(event.end);
  if (start === null || end === null) {
    throw fail("connector_unavailable", "a Google Calendar event had no start or end time");
  }
  const attendees = (event.attendees ?? []).filter((attendee) => attendee.resource !== true);
  const self = attendees.find((attendee) => attendee.self === true);
  return {
    eventId: event.id,
    calendarId,
    status: event.status ?? "confirmed",
    start,
    end,
    allDay: event.start?.date !== undefined,
    organizerIsSelf: event.organizer?.self === true,
    selfResponse: self?.responseStatus ?? null,
    attendeeCount: attendees.length,
    busy: event.transparency !== "transparent",
    hasVideoCall: videoCallUrl(event) !== null,
  };
}

export function eventDetail(calendarId: string, event: EventWire) {
  return {
    ...eventSummary(calendarId, event),
    title: event.summary ?? "",
    description: event.description ?? "",
    location: event.location ?? "",
    organizerEmail: event.organizer?.email ?? null,
    attendees: (event.attendees ?? [])
      .filter((attendee) => attendee.resource !== true && attendee.email !== undefined)
      .map((attendee) => ({
        email: attendee.email ?? "",
        name: attendee.displayName ?? "",
        response: attendee.responseStatus ?? "needsAction",
        organizer: attendee.organizer === true,
        self: attendee.self === true,
        optional: attendee.optional === true,
      })),
    videoCallUrl: videoCallUrl(event),
    recurring: event.recurringEventId !== undefined || (event.recurrence?.length ?? 0) > 0,
    updatedAt: event.updated ?? new Date(0).toISOString(),
  };
}

/** 忙段：不是「有空」型、没取消、本人没拒绝的事件；全天事件按其日期的 UTC 零点到零点算。 */
export function busyIntervalOf(
  event: EventWire,
): { readonly start: number; readonly end: number } | null {
  if (event.status === "cancelled" || event.transparency === "transparent") return null;
  const self = event.attendees?.find((attendee) => attendee.self === true);
  if (self?.responseStatus === "declined") return null;
  const start = instantOf(event.start);
  const end = instantOf(event.end);
  return start === null || end === null || end <= start ? null : { start, end };
}

function timeOf(time: z.output<typeof EventTimeWire> | undefined): string | null {
  return time?.dateTime ?? time?.date ?? null;
}

function instantOf(time: z.output<typeof EventTimeWire> | undefined): number | null {
  const value = time?.dateTime ?? (time?.date === undefined ? undefined : `${time.date}T00:00:00Z`);
  if (value === undefined) return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : at;
}

function videoCallUrl(event: EventWire): string | null {
  const video = event.conferenceData?.entryPoints?.find(
    (entry) => entry.entryPointType === "video",
  );
  return video?.uri ?? event.hangoutLink ?? null;
}

// ── 写（SIGLA-2394）─────────────────────────────────────────────────────────────────────────────────────────────────────────
// 只回 HTTP 状态与对方的对象 id：2xx / 4xx 由用例按「生效 / 确定没生效」判；429 / 5xx / 网络错误由 `ConnectorHttp` 抛出（结果不明）。
// 判官：https://developers.google.com/workspace/calendar/api/v3/reference/events/insert（客户端可指定 `id`：base32hex 5–1024 位，
// 撞已有 id 回 409——同一审批重复提交不会建出第二个事件）· …/events/patch（`sendUpdates`）· …/events/delete。

/** 写请求的事件时间：日期 → 全天 `date`，时刻 → `dateTime`（带偏移，不另给时区）。 */
function eventTimeBody(value: string): { readonly date: string } | { readonly dateTime: string } {
  return value.includes("T") ? { dateTime: value } : { date: value };
}

export interface CalendarWriteResponse {
  readonly status: number;
  /** 2xx 时对方的事件 id。 */
  readonly eventId: string | null;
}

const WrittenEventWire = z.looseObject({ id: z.string() });

function writtenId(json: unknown): string | null {
  const parsed = WrittenEventWire.safeParse(json);
  return parsed.success ? parsed.data.id : null;
}

function eventPath(api: CalendarApi, calendarId: string, eventId?: string): string {
  const base = `/calendars/${encodeURIComponent(calendarId)}/events`;
  return calendarPath(
    api.apiBaseUrl,
    eventId === undefined ? base : `${base}/${encodeURIComponent(eventId)}`,
  );
}

export async function insertEvent(
  api: CalendarApi,
  input: {
    readonly calendarId: string;
    /** 客户端指定的事件 id（审批 id 派生，幂等键）。 */
    readonly eventId: string;
    readonly title: string;
    readonly start: string;
    readonly end: string;
    readonly description?: string;
    readonly location?: string;
  },
): Promise<CalendarWriteResponse> {
  const url = new URL(eventPath(api, input.calendarId));
  url.searchParams.set("sendUpdates", "none");
  const response = await api.http.request({
    method: "POST",
    url: url.toString(),
    body: {
      id: input.eventId,
      summary: input.title,
      start: eventTimeBody(input.start),
      end: eventTimeBody(input.end),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.location === undefined ? {} : { location: input.location }),
    },
    ...signalOf(api),
  });
  return { status: response.status, eventId: writtenId(response.json) };
}

export async function patchEvent(
  api: CalendarApi,
  input: {
    readonly calendarId: string;
    readonly eventId: string;
    readonly title?: string;
    readonly start?: string;
    readonly end?: string;
    readonly description?: string;
    readonly location?: string;
    /** 完整参会人名单（加人 = 原名单 + 新人）。 */
    readonly attendees?: readonly { readonly email: string }[];
    /** `all` 给参会人发邀请 / 更新邮件（发出）；`none` 不通知任何人（自有写）。 */
    readonly sendUpdates: "all" | "none";
  },
): Promise<CalendarWriteResponse> {
  const url = new URL(eventPath(api, input.calendarId, input.eventId));
  url.searchParams.set("sendUpdates", input.sendUpdates);
  const response = await api.http.request({
    method: "PATCH",
    url: url.toString(),
    body: {
      ...(input.title === undefined ? {} : { summary: input.title }),
      ...(input.start === undefined ? {} : { start: eventTimeBody(input.start) }),
      ...(input.end === undefined ? {} : { end: eventTimeBody(input.end) }),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.location === undefined ? {} : { location: input.location }),
      ...(input.attendees === undefined ? {} : { attendees: input.attendees }),
    },
    ...signalOf(api),
  });
  return { status: response.status, eventId: writtenId(response.json) };
}

export async function deleteEvent(
  api: CalendarApi,
  input: { readonly calendarId: string; readonly eventId: string },
): Promise<CalendarWriteResponse> {
  const url = new URL(eventPath(api, input.calendarId, input.eventId));
  url.searchParams.set("sendUpdates", "none");
  const response = await api.http.request({
    method: "DELETE",
    url: url.toString(),
    ...signalOf(api),
  });
  return { status: response.status, eventId: response.status < 300 ? input.eventId : null };
}

/** 事件的写前置（ADR-0291 §3.2）：所有者是不是组织者、除所有者外有几位参会人、现有参会人邮箱。 */
export function eventOwnership(event: EventWire): {
  readonly organizerIsSelf: boolean;
  readonly otherAttendees: readonly string[];
  readonly attendeeEmails: readonly string[];
} {
  const attendees = (event.attendees ?? []).filter((attendee) => attendee.resource !== true);
  return {
    organizerIsSelf: event.organizer?.self === true,
    otherAttendees: attendees
      .filter((attendee) => attendee.self !== true && attendee.email !== undefined)
      .map((attendee) => (attendee.email ?? "").toLowerCase()),
    attendeeEmails: attendees.flatMap((attendee) =>
      attendee.email === undefined ? [] : [attendee.email],
    ),
  };
}
