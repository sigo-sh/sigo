import {
  registerCardKinds,
  type ConnectorManifest,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import {
  CreateEventInputSchema,
  DeleteEventInputSchema,
  GetEventInputSchema,
  GetEventOutputSchema,
  GetFreeBusyInputSchema,
  GetFreeBusyOutputSchema,
  GOOGLE_CALENDAR_CONNECTOR_ID,
  GOOGLE_CALENDAR_TOOL_NAMES,
  InviteAttendeesInputSchema,
  ListCalendarsInputSchema,
  ListCalendarsOutputSchema,
  ListEventsInputSchema,
  ListEventsOutputSchema,
  UpdateEventInputSchema,
} from "./googleCalendarTools";

// `google_calendar` 清单（SIGLA-2391，ADR-0291 §3.2）：service · native · oauth2，直调 Calendar API v3，不走官方 MCP。四个读 tool +
// 三个自有写 + 一个发出（SIGLA-2394）。非 venue connector 恒 deferred（ADR-0294 §1），经 `tool_search` 加载。
// scope 起步最小（ADR-0289 §5）：日历列表与事件只读。空闲忙碌由 `events.list` 推导——Google 的 `freeBusy.query` 不认这两个 scope
//（https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query），为它多要一个 scope 不值。

const READ_FACTS = {
  layer: "connector",
  connector: GOOGLE_CALENDAR_CONNECTOR_ID,
  effect: "read",
  concurrency: "parallel",
  networks: ["mainnet", "testnet"],
  exposure: "deferred",
  sources: ["user", "routine"],
  cardKinds: [],
} as const satisfies Partial<ToolFacts>;

/** 对外写的事实：确认卡 `google_calendar.event`（按存下的意图 + 建卡时读到的事件快照渲染，ADR-0290 §6）。 */
const WRITE_FACTS = {
  layer: "connector",
  connector: GOOGLE_CALENDAR_CONNECTOR_ID,
  effect: { approval: "external_write" },
  concurrency: "parallel",
  networks: ["mainnet", "testnet"],
  exposure: "deferred",
  sources: ["user", "routine"],
  taintSource: false,
  cardKinds: ["google_calendar.event"],
} as const satisfies Partial<ToolFacts>;

/** 开写时增量要的 scope（ADR-0291 §3.2）：读写事件；日历列表仍只读。 */
export const GOOGLE_CALENDAR_WRITE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
] as const;

/** 连接时请求的只读 scope（ADR-0291 §3.2）。 */
export const GOOGLE_CALENDAR_READ_SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
] as const;

const TOOLS: readonly ToolContract[] = [
  {
    name: GOOGLE_CALENDAR_TOOL_NAMES.listCalendars,
    description:
      "List the owner's Google calendars (id, name, primary, access). Most questions only need the primary calendar.",
    input: ListCalendarsInputSchema,
    output: ListCalendarsOutputSchema,
    // 日历名是 (c)。
    facts: { ...READ_FACTS, taintSource: true },
  },
  {
    name: GOOGLE_CALENDAR_TOOL_NAMES.listEvents,
    description:
      'List events in a time window on one Google calendar, ordered by start. Returns times and status by default; pass detail "titles" when the owner asks what the meetings are. Window ≤ 31 days.',
    input: ListEventsInputSchema,
    output: ListEventsOutputSchema,
    facts: { ...READ_FACTS, taintSource: true },
  },
  {
    name: GOOGLE_CALENDAR_TOOL_NAMES.getEvent,
    description:
      "Read one Google Calendar event in full: title, description, location, organizer and attendees.",
    input: GetEventInputSchema,
    output: GetEventOutputSchema,
    facts: { ...READ_FACTS, taintSource: true },
  },
  {
    name: GOOGLE_CALENDAR_TOOL_NAMES.getFreeBusy,
    description:
      "Busy intervals across one or more of the owner's Google calendars in a window (≤ 31 days), merged. Use it to find free time.",
    input: GetFreeBusyInputSchema,
    output: GetFreeBusyOutputSchema,
    facts: { ...READ_FACTS, taintSource: false },
  },
  {
    name: GOOGLE_CALENDAR_TOOL_NAMES.createEvent,
    description:
      "Create an event on the owner's own Google calendar, with no other attendees. The owner confirms it on a card before it is created. To invite people, create it first and then call google_calendar__invite_attendees.",
    input: CreateEventInputSchema,
    facts: {
      ...WRITE_FACTS,
      ext: {
        externalWriteClass: "own",
        // 新建无参会人日程 = 追加型（ADR-0292 §6）
        taintedAuto: "additive",
        editableFields: ["title", "description", "location"],
      },
    },
  },
  {
    name: GOOGLE_CALENDAR_TOOL_NAMES.updateEvent,
    description:
      "Change the title, time, notes or location of an event the owner organizes that has no other attendees. The owner confirms it on a card first. Events with other attendees cannot be changed here.",
    input: UpdateEventInputSchema,
    facts: {
      ...WRITE_FACTS,
      ext: {
        externalWriteClass: "own",
        taintedAuto: "never",
        editableFields: ["title", "description", "location"],
      },
    },
  },
  {
    name: GOOGLE_CALENDAR_TOOL_NAMES.deleteEvent,
    description:
      "Delete an event the owner organizes that has no other attendees. The owner confirms it on a card first.",
    input: DeleteEventInputSchema,
    facts: { ...WRITE_FACTS, ext: { externalWriteClass: "own", taintedAuto: "never" } },
  },
  {
    name: GOOGLE_CALENDAR_TOOL_NAMES.inviteAttendees,
    description:
      "Invite people (by email) to an event the owner organizes. Google emails each of them an invitation, which cannot be taken back, so the owner always confirms it on a card first.",
    input: InviteAttendeesInputSchema,
    facts: {
      ...WRITE_FACTS,
      ext: { externalWriteClass: "send", editableFields: ["attendees"] },
    },
  },
];

/** 本 connector 产的卡（ADR-0221 §6，`<id>.` 命名空间）。 */
export const GOOGLE_CALENDAR_CARD_KINDS = registerCardKinds(GOOGLE_CALENDAR_CONNECTOR_ID, [
  "google_calendar.event",
]);

export const GOOGLE_CALENDAR_CONNECTOR: ConnectorManifest = {
  id: GOOGLE_CALENDAR_CONNECTOR_ID,
  title: "Google Calendar",
  kind: "service",
  source: "catalog",
  implementation: "native",
  auth: "oauth2",
  oauth: {
    provider: "google",
    readScopes: GOOGLE_CALENDAR_READ_SCOPES,
    writeScopes: GOOGLE_CALENDAR_WRITE_SCOPES,
  },
  egress: ["www.googleapis.com"],
  dataUse: "no_training",
  tools: TOOLS,
  cardKinds: GOOGLE_CALENDAR_CARD_KINDS.kinds,
};
