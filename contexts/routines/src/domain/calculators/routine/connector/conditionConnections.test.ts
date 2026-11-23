import { describe, expect, it } from "vitest";

import type { Trigger } from "../../../value-objects/routine/trigger";
import { conditionConnectionIds, conditionConnectionsUsable } from "./conditionConnections";

const CAL = "11111111-2222-4333-8444-555555555555";

const TRIGGER: Trigger = {
  type: "condition",
  v: 1,
  intervalMin: 5,
  conditions: [
    { kind: "margin_ratio", v: 1, threshold: "0.8" },
    {
      kind: "calendar_upcoming",
      v: 1,
      connectionId: CAL,
      calendarIds: ["primary"],
      leadMin: 15,
      acceptedOnly: true,
      attendees: "any",
      skipAllDay: true,
    },
  ],
};

const facts = (overrides: Partial<Parameters<typeof conditionConnectionsUsable>[1]> = {}) => ({
  connections: [{ connectionId: CAL, connectorId: "google_calendar", status: "active" as const }],
  grants: [{ connectionId: CAL, level: "read" as const }],
  closed: new Set<string>(),
  ...overrides,
});

describe("connector 条件引用的连接（ADR-0297 §6）", () => {
  it("连接 id 去重列出；没有 connector 条件的触发器恒可用", () => {
    expect(conditionConnectionIds(TRIGGER)).toEqual([CAL]);
    const hlOnly: Trigger = { ...TRIGGER, conditions: [TRIGGER.conditions[0]!] } as Trigger;
    expect(conditionConnectionsUsable(hlOnly, facts({ connections: [], grants: [] }))).toBe(true);
  });

  it.each([
    { name: "只读授予、连接正常 → 可用", patch: {}, usable: true },
    {
      name: "写授予 → 可用",
      patch: { grants: [{ connectionId: CAL, level: "write" as const }] },
      usable: true,
    },
    {
      name: "待重新授权仍算可用（那是检查失败，不是不生效）",
      patch: {
        connections: [
          { connectionId: CAL, connectorId: "google_calendar", status: "needs_reauth" as const },
        ],
      },
      usable: true,
    },
    {
      name: "授予为关 → 不可用",
      patch: { grants: [{ connectionId: CAL, level: "off" as const }] },
      usable: false,
    },
    { name: "没有授予行 → 不可用", patch: { grants: [] }, usable: false },
    {
      name: "已断开 → 不可用",
      patch: {
        connections: [
          { connectionId: CAL, connectorId: "google_calendar", status: "disconnected" as const },
        ],
      },
      usable: false,
    },
    { name: "连接不存在 → 不可用", patch: { connections: [] }, usable: false },
    {
      name: "连接不是 Google Calendar → 不可用",
      patch: {
        connections: [{ connectionId: CAL, connectorId: "gmail", status: "active" as const }],
      },
      usable: false,
    },
    {
      name: "connector 被发布闸关掉 → 不可用",
      patch: { closed: new Set(["google_calendar"]) },
      usable: false,
    },
  ])("$name", ({ patch, usable }) => {
    expect(conditionConnectionsUsable(TRIGGER, facts(patch))).toBe(usable);
  });
});

describe("收到邮件引用的 Gmail 连接（ADR-0297 §4 / §6）", () => {
  const MAIL = "66666666-2222-4333-8444-555555555555";
  const EMAIL_TRIGGER: Trigger = {
    type: "condition",
    v: 1,
    intervalMin: 5,
    conditions: [
      {
        kind: "email_received",
        v: 1,
        connectionId: MAIL,
        senders: ["binance.com"],
        requireDkimAligned: true,
        inboxOnly: true,
      },
    ],
  };
  const gmailFacts = (
    overrides: Partial<Parameters<typeof conditionConnectionsUsable>[1]> = {},
  ) => ({
    connections: [{ connectionId: MAIL, connectorId: "gmail", status: "active" as const }],
    grants: [{ connectionId: MAIL, level: "read" as const }],
    closed: new Set<string>(),
    ...overrides,
  });

  it("Gmail 只读授予 → 可用；连接 id 列出", () => {
    expect(conditionConnectionIds(EMAIL_TRIGGER)).toEqual([MAIL]);
    expect(conditionConnectionsUsable(EMAIL_TRIGGER, gmailFacts())).toBe(true);
  });

  it("Gmail 发布闸关着 → 不可用（闸关时条件不生效、写入拒）", () => {
    expect(
      conditionConnectionsUsable(EMAIL_TRIGGER, gmailFacts({ closed: new Set(["gmail"]) })),
    ).toBe(false);
  });

  it("引用的连接不是 Gmail → 不可用", () => {
    expect(
      conditionConnectionsUsable(
        EMAIL_TRIGGER,
        gmailFacts({
          connections: [
            { connectionId: MAIL, connectorId: "google_calendar", status: "active" as const },
          ],
        }),
      ),
    ).toBe(false);
  });
});
