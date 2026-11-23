import { describe, expect, it } from "vitest";

import type { CalendarUpcomingCondition } from "../../../value-objects/routine/condition";
import type { CalendarEventReading } from "../../../value-objects/routine/connectorFacts";
import { evaluate, type CheckReading, type ConditionRuntimeState } from "../conditionEvaluator";
import { eventPasses, eventStartInstant, withoutShortIdentifiers } from "./calendarUpcoming";

const CONNECTION = "11111111-2222-4333-8444-555555555555";
const NOW = Date.parse("2026-11-15T10:00:00.000Z");
const MINUTE = 60_000;

const CONDITION: CalendarUpcomingCondition = {
  kind: "calendar_upcoming",
  v: 1,
  connectionId: CONNECTION,
  calendarIds: ["primary"],
  leadMin: 15,
  acceptedOnly: true,
  attendees: "any",
  skipAllDay: true,
};

function event(overrides: Partial<CalendarEventReading> & { startInMin?: number } = {}) {
  const { startInMin = 10, ...rest } = overrides;
  const start = new Date(NOW + startInMin * MINUTE).toISOString();
  return {
    eventId: "ev1",
    calendarId: "primary",
    status: "confirmed",
    start,
    end: new Date(NOW + (startInMin + 30) * MINUTE).toISOString(),
    allDay: false,
    organizerIsSelf: true,
    selfResponse: null,
    attendeeCount: 0,
    ...rest,
  } satisfies CalendarEventReading;
}

function reading(
  events: readonly CalendarEventReading[],
  at = NOW,
  timeZone: string | null = "UTC",
): CheckReading {
  return {
    checkedAt: new Date(at).toISOString(),
    intervalMin: 5,
    calendars: new Map([
      [
        CONNECTION,
        {
          dataTime: new Date(at).toISOString(),
          calendars: new Map([["primary", { timeZone, events }]]),
        },
      ],
    ]),
  };
}

/** 已过基线、没命中过任何日程的状态。 */
const ARMED: ConditionRuntimeState = {
  armed: true,
  baselinePending: false,
  snapshot: { v: 1, checkedAt: new Date(NOW - 5 * MINUTE).toISOString(), fired: {} },
};
const BASELINE: ConditionRuntimeState = { armed: true, baselinePending: true, snapshot: null };

describe("calendar_upcoming：提前量与间隔边界", () => {
  it.each([
    { name: "开始于 now + 提前量（闭区间右端）→ 命中", startInMin: 15, hit: true },
    { name: "开始于提前量内 → 命中", startInMin: 1, hit: true },
    { name: "开始于提前量外 1 分钟 → 不命中", startInMin: 16, hit: false },
    { name: "恰好此刻开始（开区间左端）→ 不命中", startInMin: 0, hit: false },
    { name: "已经开始 → 不命中", startInMin: -5, hit: false },
  ])("$name", ({ startInMin, hit }) => {
    const result = evaluate(CONDITION, ARMED, reading([event({ startInMin })]));
    expect(result.hit).toBe(hit);
    if (hit) {
      expect(result).toMatchObject({ observed: "1", threshold: "15", coin: null });
      expect(result.events?.[0]?.eventId).toBe("ev1");
    }
  });

  it("间隔 5 / 提前量 15：日程每一拍往窗口里挪 5 分钟，整个过程只命中一次", () => {
    const start = NOW + 32 * MINUTE;
    let state = ARMED;
    const hits: number[] = [];
    for (let tick = 0; tick < 8; tick += 1) {
      const at = NOW + tick * 5 * MINUTE;
      const fixed = event({
        start: new Date(start).toISOString(),
        end: new Date(start + 30 * MINUTE).toISOString(),
      });
      const result = evaluate(CONDITION, state, reading([fixed], at));
      if (result.hit) hits.push((start - at) / MINUTE);
      state = result.nextState;
    }
    // 实际提前量落在 (提前量 − 间隔, 提前量]
    expect(hits).toEqual([12]);
  });

  it("基线拍：窗口里已有的日程记为命中过、不命中；下一拍也不再报", () => {
    const first = evaluate(CONDITION, BASELINE, reading([event({ startInMin: 10 })]));
    expect(first.hit).toBe(false);
    expect(first.nextState.baselinePending).toBe(false);
    const second = evaluate(
      CONDITION,
      first.nextState,
      reading([event({ startInMin: 10 })], NOW + 5 * MINUTE),
    );
    expect(second.hit).toBe(false);
  });

  it("一拍多个合成一次命中：observed = 新成立的个数，按开始时间排序", () => {
    const result = evaluate(
      CONDITION,
      ARMED,
      reading([
        event({ eventId: "late", startInMin: 14 }),
        event({ eventId: "early", startInMin: 3 }),
      ]),
    );
    expect(result).toMatchObject({ hit: true, observed: "2" });
    expect(result.events?.map((item) => item.eventId)).toEqual(["early", "late"]);
  });

  it("命中过的开始时刻一过即从去重集合里清掉", () => {
    const hit = evaluate(CONDITION, ARMED, reading([event({ startInMin: 5 })]));
    expect(Object.keys(hit.nextState.snapshot?.fired ?? {})).toHaveLength(1);
    const later = evaluate(CONDITION, hit.nextState, reading([], NOW + 10 * MINUTE));
    expect(later.nextState.snapshot?.fired).toEqual({});
  });
});

describe("calendar_upcoming：改期", () => {
  it("同一个日程改了开始时间 → 算新的一次", () => {
    // event() 的 startInMin 相对 NOW：同一个开始时刻在后几拍仍写同一个 startInMin
    const first = evaluate(CONDITION, ARMED, reading([event({ startInMin: 10 })]));
    expect(first.hit).toBe(true);
    const unchanged = evaluate(
      CONDITION,
      first.nextState,
      reading([event({ startInMin: 10 })], NOW + 5 * MINUTE),
    );
    expect(unchanged.hit).toBe(false);
    // 往后挪 3 分钟（仍在提前量内）
    const moved = evaluate(
      CONDITION,
      unchanged.nextState,
      reading([event({ startInMin: 13 })], NOW + 5 * MINUTE),
    );
    expect(moved.hit).toBe(true);
  });

  it("同一个日程出现在两个日历里只算一次", () => {
    const condition = { ...CONDITION, calendarIds: ["primary", "team@group.calendar.google.com"] };
    const shared = event({ startInMin: 5 });
    const result = evaluate(condition, ARMED, {
      checkedAt: new Date(NOW).toISOString(),
      intervalMin: 5,
      calendars: new Map([
        [
          CONNECTION,
          {
            dataTime: new Date(NOW).toISOString(),
            calendars: new Map([
              ["primary", { timeZone: "UTC", events: [shared] }],
              [
                "team@group.calendar.google.com",
                {
                  timeZone: "UTC",
                  events: [{ ...shared, calendarId: "team@group.calendar.google.com" }],
                },
              ],
            ]),
          },
        ],
      ]),
    });
    expect(result).toMatchObject({ hit: true, observed: "1" });
  });
});

describe("calendar_upcoming：全天事件", () => {
  const allDay = (date: string) =>
    event({ start: date, end: date, allDay: true }) satisfies CalendarEventReading;

  it("跳过全天（缺省）→ 不命中", () => {
    expect(evaluate(CONDITION, ARMED, reading([allDay("2026-11-16")], NOW)).hit).toBe(false);
  });

  it("不跳过：开始按日历时区的零点算", () => {
    const condition = { ...CONDITION, skipAllDay: false, leadMin: 60 };
    // 上海 11-16 零点 = UTC 11-15 16:00；此刻 UTC 15:30 → 30 分钟后开始
    const at = Date.parse("2026-11-15T15:30:00.000Z");
    const result = evaluate(
      condition,
      { ...ARMED, snapshot: { v: 1, checkedAt: new Date(at).toISOString(), fired: {} } },
      reading([allDay("2026-11-16")], at, "Asia/Shanghai"),
    );
    expect(result.hit).toBe(true);
    // 同一刻按 UTC 零点算则还有 8.5 小时，不在 60 分钟内
    expect(evaluate(condition, ARMED, reading([allDay("2026-11-16")], at, "UTC")).hit).toBe(false);
  });

  it("eventStartInstant：日期 + 时区 → 零点时刻；坏格式 → null", () => {
    expect(eventStartInstant("2026-11-16", true, "Asia/Shanghai")).toBe(
      Date.parse("2026-11-15T16:00:00.000Z"),
    );
    expect(eventStartInstant("2026-11-16", true, null)).toBe(Date.parse("2026-11-16T00:00:00Z"));
    expect(eventStartInstant("nope", true, "UTC")).toBeNull();
    expect(eventStartInstant("nope", false, "UTC")).toBeNull();
  });
});

describe("calendar_upcoming：本人状态与参会人", () => {
  it.each([
    { name: "本人组织", patch: { organizerIsSelf: true, selfResponse: null }, accepted: true },
    {
      name: "本人已接受",
      patch: { organizerIsSelf: false, selfResponse: "accepted", attendeeCount: 2 },
      accepted: true,
    },
    {
      name: "本人未答复",
      patch: { organizerIsSelf: false, selfResponse: "needsAction", attendeeCount: 2 },
      accepted: false,
    },
    {
      name: "本人暂定",
      patch: { organizerIsSelf: false, selfResponse: "tentative", attendeeCount: 2 },
      accepted: false,
    },
    {
      name: "本人已拒绝",
      patch: { organizerIsSelf: false, selfResponse: "declined", attendeeCount: 2 },
      accepted: false,
    },
  ] as const)("只算已接受或本人组织的：$name → $accepted", ({ patch, accepted }) => {
    expect(eventPasses(CONDITION, event(patch))).toBe(accepted);
    // 关掉筛选：都算
    expect(eventPasses({ ...CONDITION, acceptedOnly: false }, event(patch))).toBe(true);
  });

  it.each([
    { attendees: "any", count: 0, self: null, pass: true },
    { attendees: "with_others", count: 0, self: null, pass: false },
    { attendees: "with_others", count: 1, self: "accepted", pass: false },
    { attendees: "with_others", count: 2, self: "accepted", pass: true },
    { attendees: "with_others", count: 1, self: null, pass: true },
    { attendees: "alone", count: 1, self: "accepted", pass: true },
    { attendees: "alone", count: 3, self: "accepted", pass: false },
  ] as const)(
    "参会人 $attendees：人数 $count（本人 $self）→ $pass",
    ({ attendees, count, self, pass }) => {
      expect(
        eventPasses(
          { ...CONDITION, attendees },
          event({ attendeeCount: count, selfResponse: self }),
        ),
      ).toBe(pass);
    },
  );

  it("取消的日程恒不算", () => {
    expect(eventPasses({ ...CONDITION, acceptedOnly: false }, event({ status: "cancelled" }))).toBe(
      false,
    );
  });
});

describe("命中快照只带 (a)（ADR-0299 §5 第 2 条）", () => {
  it("withoutShortIdentifiers 去掉日程 id 与日历 id，其余 (a) 字段原样", () => {
    const result = evaluate(CONDITION, ARMED, reading([event({ startInMin: 5 })]));
    const stripped = withoutShortIdentifiers(result.events ?? []);
    expect(stripped[0]).not.toHaveProperty("eventId");
    expect(stripped[0]).not.toHaveProperty("calendarId");
    expect(stripped[0]).toMatchObject({ allDay: false, organizerIsSelf: true, attendeeCount: 0 });
  });
});
