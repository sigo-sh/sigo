import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "./__fixtures__/approvalThread";
import { calendarEventApprovalsOf } from "./externalWriteApprovalModel";

// 对外写确认卡的读模型（SIGLA-2394）：按存下的意图 + 预览快照渲染；带修改批准后按回执里换过的意图；坏形状不出卡。

const TOOL = "google_calendar__invite_attendees";
const PREVIEW = {
  kind: "google_calendar.event",
  action: "invite",
  connection: { title: "Google Calendar", alias: "work", externalAccount: "alice@corp.com" },
  send: true,
  current: {
    title: "Desk sync",
    start: "2026-11-16T09:00:00+08:00",
    end: "2026-11-16T09:30:00+08:00",
    allDay: false,
    otherAttendees: 1,
  },
  editableFields: ["attendees"],
};
const INTENT = (attendees: readonly string[]) => ({
  connectorId: "google_calendar",
  connectionId: "c1",
  args: { calendarId: "primary", eventId: "e1", attendees },
});

function message(id: string, preview: unknown, metadata?: unknown): UIMessage {
  return {
    id,
    role: "assistant",
    parts: [
      {
        type: `tool-${TOOL}`,
        toolCallId: "t1",
        state: "output-available",
        input: {},
        output: {
          status: "awaiting_approval",
          approvalId: "a1",
          kind: "external_write",
          intent: INTENT(["bob@example.com", "carol@example.com"]),
          preview,
          reasonCodes: ["external_send"],
          deadline: "2026-11-15T00:00:00.000Z",
          duplicate: false,
          message: "…",
        },
      },
    ] as UIMessage["parts"],
    ...(metadata === undefined ? {} : { metadata }),
  };
}

describe("calendarEventApprovalsOf", () => {
  it("待确认：卡头连接别名与外部账号、发出警示、存下的入参", () => {
    const thread = [message("m1", PREVIEW)];
    const [card] = calendarEventApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card).toMatchObject({
      approvalId: "a1",
      action: "invite",
      send: true,
      connection: { alias: "work", externalAccount: "alice@corp.com" },
      args: { attendees: ["bob@example.com", "carol@example.com"], title: null },
      editableFields: ["attendees"],
      status: "pending",
      outcome: null,
    });
  });

  it("带修改批准后执行了：按回执里换过的意图显示、done", () => {
    const receipt = {
      approvalId: "a1",
      kind: "external_write",
      action: TOOL,
      intent: INTENT(["carol@example.com"]),
      status: "executed",
      result: { ok: true, objectId: "e1" },
      resolvedAt: "2026-11-14T10:00:00.000Z",
    };
    const thread = [message("m1", PREVIEW, { approvalReceipts: [receipt] })];
    const [card] = calendarEventApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card).toMatchObject({
      args: { attendees: ["carol@example.com"] },
      status: "done",
      outcome: { status: "done" },
    });
  });

  it("在 Telegram 里结算的（SIGLA-2475）：decidedInTelegram；App 里答的、旧回执（没有 decidedBy）都是 false", () => {
    const receipt = (decidedBy?: string) => ({
      approvalId: "a1",
      kind: "external_write",
      action: TOOL,
      intent: INTENT(["carol@example.com"]),
      status: "denied",
      result: null,
      resolvedAt: "2026-11-14T10:00:00.000Z",
      ...(decidedBy === undefined ? {} : { decidedBy }),
    });
    const cardOf = (decidedBy?: string) => {
      const thread = [message("m1", PREVIEW, { approvalReceipts: [receipt(decidedBy)] })];
      return calendarEventApprovalsOf(thread[0]!, approvalIndexOf(thread))[0];
    };
    expect(cardOf("telegram")).toMatchObject({ status: "declined", decidedInTelegram: true });
    expect(cardOf("web")?.decidedInTelegram).toBe(false);
    expect(cardOf()?.decidedInTelegram).toBe(false);
    expect(cardOf("carrier-pigeon")?.decidedInTelegram).toBe(false);
  });

  it("结果不明：rejected / unresolved", () => {
    const receipt = {
      approvalId: "a1",
      kind: "external_write",
      action: TOOL,
      intent: INTENT(["bob@example.com", "carol@example.com"]),
      status: "failed",
      result: { ok: false, error: "unresolved", message: "…" },
      resolvedAt: "2026-11-14T10:00:00.000Z",
    };
    const thread = [message("m1", PREVIEW, { approvalReceipts: [receipt] })];
    const [card] = calendarEventApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card?.outcome).toEqual({ status: "rejected", failure: "unresolved" });
  });

  it("老卡（没有 SIGLA-2395 的键）：主日历、不出「批准并自动」、无警示", () => {
    const thread = [message("m1", PREVIEW)];
    const [card] = calendarEventApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card).toMatchObject({
      calendar: null,
      offerAutoOwn: false,
      warnings: null,
      auto: false,
    });
  });

  it("发出卡：读出污染警示；就算预览带 offerAutoOwn 也不出按钮", () => {
    const warnings = { newRecipients: ["eve@evil.io"], unverifiedLinks: [] };
    const thread = [message("m1", { ...PREVIEW, offerAutoOwn: true, warnings })];
    const [card] = calendarEventApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card).toMatchObject({ offerAutoOwn: false, warnings });
  });

  it("警示坏形状按没有", () => {
    const thread = [message("m1", { ...PREVIEW, warnings: { newRecipients: [1] } })];
    const [card] = calendarEventApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card?.warnings).toBeNull();
  });

  it("自有写：非主日历标出、offerAutoOwn 透出", () => {
    const own = {
      ...PREVIEW,
      action: "create",
      send: false,
      current: null,
      editableFields: ["title"],
      calendar: "team@group.calendar.google.com",
      offerAutoOwn: true,
    };
    const thread = [message("m1", own)];
    const [card] = calendarEventApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card).toMatchObject({
      calendar: "team@group.calendar.google.com",
      offerAutoOwn: true,
      warnings: null,
    });
  });

  it("自动执行的（executed_within_policy）：auto、按即时输出结算为 done", () => {
    const own = { ...PREVIEW, action: "create", send: false, current: null, editableFields: [] };
    const thread: UIMessage[] = [
      {
        id: "m1",
        role: "assistant",
        parts: [
          {
            type: "tool-google_calendar__create_event",
            toolCallId: "t1",
            state: "output-available",
            input: {},
            output: {
              status: "executed_within_policy",
              approvalId: "a1",
              kind: "external_write",
              intent: {
                connectorId: "google_calendar",
                connectionId: "c1",
                args: {
                  calendarId: "primary",
                  title: "Gym",
                  start: "2026-11-16",
                  end: "2026-11-17",
                },
              },
              preview: own,
              executionTargets: [],
              approvalStatus: "executed",
              result: { ok: true, objectId: "e9" },
              message: "…",
            },
          },
        ] as UIMessage["parts"],
      },
    ];
    const [card] = calendarEventApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card).toMatchObject({ auto: true, status: "done", deadline: null });
  });

  it("坏预览不出卡", () => {
    const thread = [message("m1", { ...PREVIEW, action: "rsvp" })];
    expect(calendarEventApprovalsOf(thread[0]!, approvalIndexOf(thread))).toEqual([]);
  });
});
