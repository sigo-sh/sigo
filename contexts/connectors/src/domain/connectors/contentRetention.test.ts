import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import {
  connectorContentTtlMs,
  contentExpiredText,
  redactConnectorInput,
  redactConnectorOutput,
  redactConnectorToolParts,
  taintRefIdOnly,
  taintSourcesIdOnly,
} from "./contentRetention";
import { GOOGLE_CALENDAR_CONNECTOR } from "./google-calendar/googleCalendarConnector";
import { GOOGLE_CALENDAR_TOOL_NAMES } from "./google-calendar/googleCalendarTools";

// connector 内容留存（ADR-0299 §1–§3，SIGLA-2398）：(b)(c) 字段换占位，(a) 字段、对象 id、时间、计数、枚举留下。

const contract = (name: string) =>
  GOOGLE_CALENDAR_CONNECTOR.tools.find((tool) => tool.name === name)!;
const P = contentExpiredText("Google Calendar", "2026-10-01T00:00:00.000Z");
const wrapped = (text: string) =>
  `<<<untrusted_content id="n1">>>\n${text}\n<<<end_untrusted_content id="n1">>>`;

const EVENT_OUTPUT = {
  asOf: "2026-10-01T00:00:00.000Z",
  connector: "google_calendar",
  connection: "work",
  event: {
    eventId: "evt_123",
    calendarId: "alice@corp.example",
    status: "confirmed",
    start: "2026-10-02T09:00:00+08:00",
    end: "2026-10-02T10:00:00+08:00",
    allDay: false,
    organizerIsSelf: false,
    selfResponse: "accepted",
    attendeeCount: 2,
    busy: true,
    hasVideoCall: true,
    title: wrapped("Q4 layoffs review"),
    description: wrapped("Bring the list"),
    location: wrapped("Room 4"),
    organizerEmail: "boss@corp.example",
    attendees: [
      {
        email: "alice@corp.example",
        name: wrapped("Alice"),
        response: "accepted",
        organizer: false,
        self: true,
        optional: false,
      },
    ],
    videoCallUrl: wrapped("https://meet.google.com/abc"),
    recurring: false,
    updatedAt: "2026-09-30T00:00:00.000Z",
  },
};

describe("redactConnectorOutput（读 tool：按出参信任声明）", () => {
  it("(b)(c) 换占位：标题 / 描述 / 地点 / 邮箱 / 名字 / 会议链接 / 别名；(a) 与对象 id 留", () => {
    const out = redactConnectorOutput(
      contract(GOOGLE_CALENDAR_TOOL_NAMES.getEvent),
      EVENT_OUTPUT,
      P,
    ) as typeof EVENT_OUTPUT;
    expect(out.event).toMatchObject({
      eventId: "evt_123",
      status: "confirmed",
      start: "2026-10-02T09:00:00+08:00",
      attendeeCount: 2,
      busy: true,
      updatedAt: "2026-09-30T00:00:00.000Z",
      calendarId: P,
      title: P,
      description: P,
      location: P,
      organizerEmail: P,
      videoCallUrl: P,
    });
    expect(out.event.attendees[0]).toMatchObject({ email: P, name: P, response: "accepted" });
    expect(out.connection).toBe(P);
    expect(out.asOf).toBe("2026-10-01T00:00:00.000Z");
    for (const secret of ["Q4 layoffs", "alice@", "boss@", "Room 4", "meet.google.com", "work"]) {
      expect(JSON.stringify(out)).not.toContain(secret);
    }
  });

  it("失败输出：说明与卡（含别名）换掉，错误码留", () => {
    expect(
      redactConnectorOutput(
        contract(GOOGLE_CALENDAR_TOOL_NAMES.getEvent),
        {
          error: "connection_unavailable",
          message: 'the "work" connection…',
          cards: [{ alias: "work" }],
        },
        P,
      ),
    ).toEqual({ error: "connection_unavailable", message: P, cards: [] });
  });
});

describe("redactConnectorInput / 写 tool 即时输出", () => {
  it("入参：自由文本与邮箱换，时间 / 正则约束的 id 留", () => {
    expect(
      redactConnectorInput(
        contract(GOOGLE_CALENDAR_TOOL_NAMES.createEvent),
        {
          calendarId: "primary",
          title: "Gym",
          start: "2026-10-02",
          end: "2026-10-03",
          description: "d",
          connection: "work",
        },
        P,
      ),
    ).toEqual({
      calendarId: "primary",
      title: P,
      start: "2026-10-02",
      end: "2026-10-03",
      description: P,
      connection: P,
    });
    expect(
      redactConnectorInput(
        contract(GOOGLE_CALENDAR_TOOL_NAMES.inviteAttendees),
        { calendarId: "alice@corp.example", eventId: "evt_1", attendees: ["bob@x.example"] },
        P,
      ),
    ).toEqual({ calendarId: P, eventId: "evt_1", attendees: [P] });
  });

  it("确认卡即时输出：意图入参、卡上标题 / 别名 / 账号 / 警示与来源邮箱换掉；状态、审批 id、结果对象 id 留", () => {
    const out = redactConnectorOutput(
      contract(GOOGLE_CALENDAR_TOOL_NAMES.inviteAttendees),
      {
        status: "awaiting_approval",
        approvalId: "a1",
        kind: "external_write",
        intent: {
          connectorId: "google_calendar",
          connectionId: "c1",
          args: { eventId: "evt_1", attendees: ["bob@x.example"] },
        },
        preview: {
          kind: "google_calendar.event",
          action: "invite",
          connection: {
            title: "Google Calendar",
            alias: "work",
            externalAccount: "alice@corp.example",
          },
          send: true,
          current: {
            title: "Q4 layoffs review",
            start: "s",
            end: "e",
            allDay: false,
            otherAttendees: 1,
          },
          editableFields: ["attendees"],
          warnings: { newRecipients: ["bob@x.example"], unverifiedLinks: [] },
        },
        taintSources: [
          { kind: "connector", connector: "google_calendar", ref: "alice@corp.example:evt_1" },
        ],
        deadline: "2026-10-02T00:00:00.000Z",
        message: "The user now sees a confirmation card…",
        result: { ok: true, objectId: "evt_1" },
      },
      P,
    );
    expect(out).toMatchObject({
      status: "awaiting_approval",
      approvalId: "a1",
      intent: {
        connectorId: "google_calendar",
        connectionId: "c1",
        args: { eventId: "evt_1", attendees: [P] },
      },
      preview: {
        kind: "google_calendar.event",
        connection: { title: "Google Calendar", alias: P, externalAccount: P },
        current: { title: P, otherAttendees: 1 },
      },
      taintSources: [{ kind: "connector", connector: "google_calendar", ref: "evt_1" }],
      result: { ok: true, objectId: "evt_1" },
    });
    expect(JSON.stringify(out)).not.toMatch(/alice@|bob@|layoffs|"work"/);
  });
});

describe("redactConnectorToolParts", () => {
  it("只换给定 tool 调用的 part；其余（含 HL 与文字）不动；没换回 null", () => {
    const message: UIMessage = {
      id: "m1",
      role: "assistant",
      parts: [
        { type: "text", text: "你明天 9 点有会。" },
        {
          type: "tool-google_calendar__get_event",
          toolCallId: "t1",
          state: "output-available",
          input: { eventId: "evt_123" },
          output: EVENT_OUTPUT,
        },
        {
          type: "tool-google_calendar__get_event",
          toolCallId: "t2",
          state: "output-available",
          input: { eventId: "evt_9" },
          output: EVENT_OUTPUT,
        },
      ] as UIMessage["parts"],
    };
    const contractOf = (name: string) =>
      GOOGLE_CALENDAR_CONNECTOR.tools.find((tool) => tool.name === name);
    const result = redactConnectorToolParts(message, new Map([["t1", P]]), contractOf);
    expect(result?.redacted).toBe(1);
    expect(JSON.stringify(result?.message.parts[1])).not.toContain("Q4 layoffs");
    expect(result?.message.parts[0]).toEqual(message.parts[0]);
    expect(result?.message.parts[2]).toEqual(message.parts[2]);
    expect(redactConnectorToolParts(message, new Map([["nope", P]]), contractOf)).toBeNull();
  });
});

describe("留存时长与来源 ref", () => {
  it.each<[number | undefined, number]>([
    [undefined, 30],
    [7, 7],
    [90, 30],
    [0, 30],
  ])("KV %s 天 → %s 天（只许调短）", (configured, days) => {
    expect(connectorContentTtlMs(configured)).toBe(days * 86_400_000);
  });

  it("ref 只留对象 id；非 connector 来源不动", () => {
    expect(taintRefIdOnly("alice@corp.example:evt_1")).toBe("evt_1");
    expect(taintRefIdOnly("primary:2026-10-01T00:00:00Z")).toBe("primary:2026-10-01T00:00:00Z");
    expect(taintRefIdOnly("google_calendar__list_events")).toBe("google_calendar__list_events");
    expect(
      taintSourcesIdOnly([
        { kind: "web", ref: "a@b.example" },
        { kind: "connector", connector: "google_calendar", ref: "a@b.example:evt" },
      ]),
    ).toEqual([
      { kind: "web", ref: "a@b.example" },
      { kind: "connector", connector: "google_calendar", ref: "evt" },
    ]);
  });
});
