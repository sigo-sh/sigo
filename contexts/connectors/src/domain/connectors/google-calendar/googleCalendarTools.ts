import { z } from "zod";

import { emailText, patternText, serviceEnvelopeShape, untrustedText } from "@sigla/agent-tooling";

// `google_calendar` 只读 tool 的契约（SIGLA-2391，ADR-0291 §3.2）：入参给模型、出参按 ADR-0292 §2 逐字段分级——起止时间、状态、
// 「是否本人组织」是 (a)，邮箱按格式清洗后是 (b)，标题 / 描述 / 地点 / 日历名是 (c)。列表默认只回 (a)(b)（「今天几点有会」不污染），
// 标题按需（`detail: "titles"`），正文只在 `get_event`。
// 判官：https://developers.google.com/workspace/calendar/api/v3/reference/events/list ·
// https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list

export const GOOGLE_CALENDAR_CONNECTOR_ID = "google_calendar";

export const GOOGLE_CALENDAR_TOOL_NAMES = {
  listCalendars: "google_calendar__list_calendars",
  listEvents: "google_calendar__list_events",
  getEvent: "google_calendar__get_event",
  getFreeBusy: "google_calendar__get_free_busy",
  createEvent: "google_calendar__create_event",
  updateEvent: "google_calendar__update_event",
  deleteEvent: "google_calendar__delete_event",
  inviteAttendees: "google_calendar__invite_attendees",
} as const;
export type GoogleCalendarToolName =
  (typeof GOOGLE_CALENDAR_TOOL_NAMES)[keyof typeof GOOGLE_CALENDAR_TOOL_NAMES];

/** 对外写 tool（SIGLA-2394，ADR-0291 §3.2）：前三个是自有写，`invite_attendees` 是发出。 */
export const GOOGLE_CALENDAR_WRITE_TOOL_NAMES = [
  GOOGLE_CALENDAR_TOOL_NAMES.createEvent,
  GOOGLE_CALENDAR_TOOL_NAMES.updateEvent,
  GOOGLE_CALENDAR_TOOL_NAMES.deleteEvent,
  GOOGLE_CALENDAR_TOOL_NAMES.inviteAttendees,
] as const;
export type GoogleCalendarWriteToolName = (typeof GOOGLE_CALENDAR_WRITE_TOOL_NAMES)[number];

export function isGoogleCalendarWriteTool(name: string): name is GoogleCalendarWriteToolName {
  return (GOOGLE_CALENDAR_WRITE_TOOL_NAMES as readonly string[]).includes(name);
}

/** 只读 tool。 */
export type GoogleCalendarReadToolName = Exclude<
  GoogleCalendarToolName,
  GoogleCalendarWriteToolName
>;

/** 一次读的时间窗上限：够「下个月有什么」，又不至于一次拉出几百条。 */
export const CALENDAR_WINDOW_MAX_DAYS = 31;
export const CALENDAR_EVENTS_MAX = 100;
export const CALENDAR_LIST_MAX = 100;
export const FREE_BUSY_CALENDARS_MAX = 10;

/**
 * Google 日历 id：主日历是所有者邮箱（或 `primary`），其余形如 `…@group.calendar.google.com`（节假日日历带 `#`）。只放标识字符，不放空白与
 * 尖括号（tool 出参不过即降 (c)）。
 */
export const CALENDAR_ID_PATTERN = /^[A-Za-z0-9._%+#@-]{1,256}$/;

/** 事件 id：base32hex，重复事件的实例带 `_<时间>` 后缀。 */
export const EVENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,1024}$/;
const TIME_ZONE_PATTERN = /^[A-Za-z0-9_+/-]{1,64}$/;

const CalendarIdInput = z
  .string()
  .regex(CALENDAR_ID_PATTERN, "calendarId must be a calendar id from list_calendars, or primary")
  .default("primary")
  .describe(
    'Calendar id from google_calendar__list_calendars; "primary" is the owner\'s main calendar.',
  );

const TimeInput = z.iso.datetime({ offset: true });

const TimeWindowShape = {
  timeMin: TimeInput.describe(
    "Window start, RFC 3339 with offset, e.g. 2026-11-14T00:00:00+08:00. Use the owner's time zone.",
  ),
  timeMax: TimeInput.describe("Window end (exclusive), RFC 3339 with offset."),
} as const;

/** 时间窗：起止都要带时区偏移（RFC 3339），止 > 起、跨度 ≤ 31 天。 */
function refineWindow<S extends z.ZodType<{ timeMin: string; timeMax: string }>>(schema: S) {
  return schema
    .refine((input) => Date.parse(input.timeMax) > Date.parse(input.timeMin), {
      message: "timeMax must be after timeMin",
      path: ["timeMax"],
    })
    .refine(
      (input) =>
        Date.parse(input.timeMax) - Date.parse(input.timeMin) <=
        CALENDAR_WINDOW_MAX_DAYS * 86_400_000,
      { message: `the window must be at most ${CALENDAR_WINDOW_MAX_DAYS} days`, path: ["timeMax"] },
    );
}

/** 起止：定时事件是带偏移的时刻，全天事件是日期。 */
const EventTimeSchema = z.union([z.iso.datetime({ offset: true }), z.iso.date()]);

/** 所有者（或某位参会人）对日程的答复（Google `responseStatus`）。 */
export const RESPONSE_STATUSES = ["needsAction", "declined", "tentative", "accepted"] as const;

const EventSummaryShape = {
  eventId: patternText(EVENT_ID_PATTERN),
  calendarId: patternText(CALENDAR_ID_PATTERN),
  status: z.enum(["confirmed", "tentative", "cancelled"]),
  start: EventTimeSchema,
  end: EventTimeSchema,
  allDay: z.boolean(),
  /** 所有者自己是组织者。 */
  organizerIsSelf: z.boolean(),
  /** 所有者的答复；不是参会人（自己的事件）→ null。 */
  selfResponse: z.enum(RESPONSE_STATUSES).nullable(),
  attendeeCount: z.int().min(0),
  /** 占用时间（`transparency: opaque`）；false = 「有空」型事件，不算忙。 */
  busy: z.boolean(),
  hasVideoCall: z.boolean(),
} as const;

// ── list_calendars ───────────────────────────────────────────────────────────

export const ListCalendarsInputSchema = z.strictObject({});
export type ListCalendarsInput = z.output<typeof ListCalendarsInputSchema>;

export const ListCalendarsOutputSchema = z.strictObject({
  ...serviceEnvelopeShape(GOOGLE_CALENDAR_CONNECTOR_ID),
  calendars: z.array(
    z.strictObject({
      calendarId: patternText(CALENDAR_ID_PATTERN),
      /** 日历名：所有者或别人起的，(c)。 */
      name: untrustedText({ maxChars: 120 }),
      primary: z.boolean(),
      accessRole: z.enum(["freeBusyReader", "reader", "writer", "owner"]),
      timeZone: patternText(TIME_ZONE_PATTERN).nullable(),
    }),
  ),
});
export type ListCalendarsOutput = z.output<typeof ListCalendarsOutputSchema>;

// ── list_events ──────────────────────────────────────────────────────────────

export const CALENDAR_EVENT_DETAILS = ["times", "titles"] as const;

export const ListEventsInputSchema = refineWindow(
  z.strictObject({
    ...TimeWindowShape,
    calendarId: CalendarIdInput,
    query: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe("Optional free-text filter (title, description, location, attendees)."),
    detail: z
      .enum(CALENDAR_EVENT_DETAILS)
      .default("times")
      .describe(
        'What to return per event. "times" (default): times, status and attendee counts only. "titles": also title and location — use it when the owner asks what the meetings are.',
      ),
    limit: z.int().min(1).max(CALENDAR_EVENTS_MAX).default(50).describe("Max events to return."),
  }),
);
export type ListEventsInput = z.output<typeof ListEventsInputSchema>;

export const ListEventsOutputSchema = z.strictObject({
  ...serviceEnvelopeShape(GOOGLE_CALENDAR_CONNECTOR_ID),
  calendarId: patternText(CALENDAR_ID_PATTERN),
  timeZone: patternText(TIME_ZONE_PATTERN).nullable(),
  events: z.array(
    z.strictObject({
      ...EventSummaryShape,
      /** 仅 `detail: titles`。 */
      title: untrustedText({ maxChars: 200 }).optional(),
      location: untrustedText({ maxChars: 200 }).optional(),
    }),
  ),
});
export type ListEventsOutput = z.output<typeof ListEventsOutputSchema>;

// ── get_event ────────────────────────────────────────────────────────────────

export const GetEventInputSchema = z.strictObject({
  calendarId: CalendarIdInput,
  eventId: z
    .string()
    .regex(EVENT_ID_PATTERN, "eventId must be an event id from list_events")
    .describe("Event id from google_calendar__list_events."),
});
export type GetEventInput = z.output<typeof GetEventInputSchema>;

export const GetEventOutputSchema = z.strictObject({
  ...serviceEnvelopeShape(GOOGLE_CALENDAR_CONNECTOR_ID),
  event: z.strictObject({
    ...EventSummaryShape,
    title: untrustedText({ maxChars: 200 }),
    description: untrustedText({ maxChars: 2_000 }),
    location: untrustedText({ maxChars: 200 }),
    organizerEmail: emailText().nullable(),
    attendees: z.array(
      z.strictObject({
        email: emailText(),
        /** 对方自己填的显示名，(c)。 */
        name: untrustedText({ maxChars: 80 }),
        response: z.enum(RESPONSE_STATUSES),
        organizer: z.boolean(),
        self: z.boolean(),
        optional: z.boolean(),
      }),
    ),
    /** 视频会议入口（Meet 等）的 URL；来自对方事件，(c)。 */
    videoCallUrl: untrustedText({ maxChars: 300 }).nullable(),
    recurring: z.boolean(),
    updatedAt: z.iso.datetime({ offset: true }),
  }),
});
export type GetEventOutput = z.output<typeof GetEventOutputSchema>;

// ── get_free_busy ────────────────────────────────────────────────────────────

export const GetFreeBusyInputSchema = refineWindow(
  z.strictObject({
    ...TimeWindowShape,
    calendarIds: z
      .array(z.string().regex(CALENDAR_ID_PATTERN))
      .min(1)
      .max(FREE_BUSY_CALENDARS_MAX)
      .default(["primary"])
      .describe("Calendars to merge; defaults to the primary calendar."),
  }),
);
export type GetFreeBusyInput = z.output<typeof GetFreeBusyInputSchema>;

export const GetFreeBusyOutputSchema = z.strictObject({
  ...serviceEnvelopeShape(GOOGLE_CALENDAR_CONNECTOR_ID),
  timeMin: z.iso.datetime({ offset: true }),
  timeMax: z.iso.datetime({ offset: true }),
  /** 各日历忙段合并后的区间，按开始升序、互不重叠。 */
  busy: z.array(
    z.strictObject({
      start: z.iso.datetime({ offset: true }),
      end: z.iso.datetime({ offset: true }),
    }),
  ),
  /** 读不到的日历（没权限 / 不存在），没算进 `busy`。 */
  unavailableCalendars: z.array(patternText(CALENDAR_ID_PATTERN)),
});
export type GetFreeBusyOutput = z.output<typeof GetFreeBusyOutputSchema>;

// ── 对外写（SIGLA-2394，ADR-0291 §3.2 / ADR-0290 §2）────────────────────────────────────────────────────────────────────────
// 入参只放所有者自己日历上的字段：`create_event` / `update_event` 没有参会人字段（加参会人 = 发邀请 = 发出，归 `invite_attendees`）。
// 写只落所有者的日历；`update_event` / `delete_event` 只对「所有者是组织者且没有其他参会人」的事件生效（建卡与执行前各核一次）。
// 判官：https://developers.google.com/workspace/calendar/api/v3/reference/events/insert ·
// https://developers.google.com/workspace/calendar/api/v3/reference/events/patch ·
// https://developers.google.com/workspace/calendar/api/v3/reference/events/delete

export const CALENDAR_TITLE_MAX = 200;
export const CALENDAR_DESCRIPTION_MAX = 2_000;
export const CALENDAR_LOCATION_MAX = 200;
/** 一次邀请的人数上限：发出不可撤回，一张卡上的收件人要能一眼看完。 */
export const CALENDAR_INVITEES_MAX = 20;

const WriteCalendarIdInput = z
  .string()
  .regex(CALENDAR_ID_PATTERN, "calendarId must be a calendar id from list_calendars, or primary")
  .default("primary")
  .describe(
    'Calendar id from google_calendar__list_calendars that the owner can edit; "primary" is the owner\'s main calendar.',
  );

const EventIdInput = z
  .string()
  .regex(EVENT_ID_PATTERN, "eventId must be an event id from list_events")
  .describe("Event id from google_calendar__list_events.");

const EventTimeInput = EventTimeSchema.describe(
  "RFC 3339 with offset for a timed event (2026-11-14T15:00:00+08:00), or a date (2026-11-14) for an all-day event.",
);

const TitleInput = z.string().trim().min(1).max(CALENDAR_TITLE_MAX).describe("Event title.");
const DescriptionInput = z
  .string()
  .max(CALENDAR_DESCRIPTION_MAX)
  .describe("Event notes (plain text).");
const LocationInput = z.string().max(CALENDAR_LOCATION_MAX).describe("Where it happens.");

const isDate = (value: string) => !value.includes("T");

/** 起止同为日期（全天）或同为时刻，且止 > 起（全天事件止是不含的那一天）。 */
function refineEventTimes(input: {
  readonly start?: string | undefined;
  readonly end?: string | undefined;
}): boolean {
  if (input.start === undefined || input.end === undefined) return true;
  if (isDate(input.start) !== isDate(input.end)) return false;
  return Date.parse(input.end) > Date.parse(input.start);
}

const TIMES_MESSAGE = {
  message:
    "start and end must both be dates (all-day) or both be times, and end must be after start",
  path: ["end"],
};

export const CreateEventInputSchema = z
  .strictObject({
    calendarId: WriteCalendarIdInput,
    title: TitleInput,
    start: EventTimeInput,
    end: EventTimeInput.describe(
      "End: same form as start; exclusive (an all-day event on 2026-11-14 ends 2026-11-15).",
    ),
    description: DescriptionInput.optional(),
    location: LocationInput.optional(),
  })
  .refine(refineEventTimes, TIMES_MESSAGE);
export type CreateEventInput = z.output<typeof CreateEventInputSchema>;

export const UpdateEventInputSchema = z
  .strictObject({
    calendarId: WriteCalendarIdInput,
    eventId: EventIdInput,
    title: TitleInput.optional(),
    start: EventTimeInput.optional(),
    end: EventTimeInput.optional(),
    description: DescriptionInput.optional(),
    location: LocationInput.optional(),
  })
  .refine(
    (input) =>
      input.title !== undefined ||
      input.start !== undefined ||
      input.end !== undefined ||
      input.description !== undefined ||
      input.location !== undefined,
    { message: "change at least one of title, start, end, description, location" },
  )
  .refine((input) => (input.start === undefined) === (input.end === undefined), {
    message: "give start and end together",
    path: ["end"],
  })
  .refine(refineEventTimes, TIMES_MESSAGE);
export type UpdateEventInput = z.output<typeof UpdateEventInputSchema>;

export const DeleteEventInputSchema = z.strictObject({
  calendarId: WriteCalendarIdInput,
  eventId: EventIdInput,
});
export type DeleteEventInput = z.output<typeof DeleteEventInputSchema>;

/** 邀请对象：邮箱（小写规范化，同一个人不重复）。 */
const InviteeInput = z.email().max(254).toLowerCase();

export const InviteAttendeesInputSchema = z
  .strictObject({
    calendarId: WriteCalendarIdInput,
    eventId: EventIdInput,
    attendees: z
      .array(InviteeInput)
      .min(1)
      .max(CALENDAR_INVITEES_MAX)
      .describe(
        "Email addresses to invite. Google emails each of them an invitation; this cannot be undone.",
      ),
  })
  .refine((input) => new Set(input.attendees).size === input.attendees.length, {
    message: "attendees must not repeat",
    path: ["attendees"],
  });
export type InviteAttendeesInput = z.output<typeof InviteAttendeesInputSchema>;
