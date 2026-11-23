import { describe, expect, it } from "vitest";
import { z } from "zod";

import { canonicalIntent, intentHashOf } from "./intent";
import { approvalChangedEventSchema, approvalProjectionSchema } from "./projection";
import { isEditable, settleOnOf } from "./settlement";
import {
  APPROVAL_STATUS_RANK,
  APPROVAL_STATUSES,
  isApprovalOutcome,
  type ApprovalStatus,
} from "./status";
import { nextApproval, type ApprovalEvent } from "./transitions";

const DEADLINE = 1_000_000;
const state = (status: ApprovalStatus) => ({ status, deadline: DEADLINE });

describe("nextApproval：全迁移表", () => {
  const events: readonly ApprovalEvent[] = [
    { type: "approve", nowMs: DEADLINE - 1 },
    { type: "approve", nowMs: DEADLINE },
    { type: "deny" },
    { type: "expire", nowMs: DEADLINE - 1 },
    { type: "expire", nowMs: DEADLINE },
    { type: "executed" },
    { type: "failed" },
  ];
  // 行 = 起始状态，列 = 上面的事件；null = 非法迁移
  const table: Record<ApprovalStatus, readonly (ApprovalStatus | null)[]> = {
    pending: ["approved", null, "denied", null, "expired", null, null],
    approved: [null, null, null, null, "failed", "executed", "failed"],
    executed: [null, null, null, null, null, null, null],
    failed: [null, null, null, null, null, null, null],
    denied: [null, null, null, null, null, null, null],
    expired: [null, null, null, null, null, null, null],
  };

  for (const from of APPROVAL_STATUSES) {
    events.forEach((event, column) => {
      it(`${from} + ${JSON.stringify(event)} → ${String(table[from][column])}`, () => {
        expect(nextApproval(state(from), event)).toBe(table[from][column]);
      });
    });
  }
});

describe("APPROVAL_STATUS_RANK", () => {
  it("每条合法迁移的 rank 严格上升（投影单调前进）", () => {
    const events: readonly ApprovalEvent[] = [
      { type: "approve", nowMs: 0 },
      { type: "deny" },
      { type: "expire", nowMs: DEADLINE },
      { type: "executed" },
      { type: "failed" },
    ];
    let transitions = 0;
    for (const from of APPROVAL_STATUSES) {
      for (const event of events) {
        const to = nextApproval(state(from), event);
        if (to === null) continue;
        transitions += 1;
        expect(APPROVAL_STATUS_RANK[to]).toBeGreaterThan(APPROVAL_STATUS_RANK[from]);
      }
    }
    expect(transitions).toBe(6);
  });

  it("终态同为 2，且恰是结算态", () => {
    for (const status of APPROVAL_STATUSES) {
      expect(APPROVAL_STATUS_RANK[status] === 2).toBe(isApprovalOutcome(status));
    }
  });
});

describe("canonicalIntent", () => {
  const base = { scope: "b1", kind: "persistent_change", action: "propose_routine" } as const;

  it("与键序无关（递归）", () => {
    expect(canonicalIntent({ ...base, intent: { name: "n", trigger: { type: "x", v: 1 } } })).toBe(
      canonicalIntent({ ...base, intent: { trigger: { v: 1, type: "x" }, name: "n" } }),
    );
  });

  it("只看作用域 / kind / 动作 / 意图：多传的字段不进哈希输入", () => {
    expect(canonicalIntent({ ...base, intent: 1, sourceToolCallId: "c1" } as never)).toBe(
      canonicalIntent({ ...base, intent: 1, sourceToolCallId: "c2" } as never),
    );
  });

  it("任一参数 / 作用域 / 动作 / kind 变化即不同", () => {
    const same = canonicalIntent({ ...base, intent: { price: "60000" } });
    expect(canonicalIntent({ ...base, intent: { price: "60001" } })).not.toBe(same);
    expect(canonicalIntent({ ...base, scope: "b2", intent: { price: "60000" } })).not.toBe(same);
    expect(canonicalIntent({ ...base, action: "x", intent: { price: "60000" } })).not.toBe(same);
    expect(canonicalIntent({ ...base, kind: "y", intent: { price: "60000" } })).not.toBe(same);
  });

  // 🔒 与改名前（`botId` 入参）逐字节相同：期望值由改动前的实现算出，键名一变已落库的待确认卡就对不上了
  it("序列化与哈希和改名前逐字节相同", async () => {
    const order = {
      scope: "b1",
      kind: "venue_write",
      action: "hl__place_order",
      intent: { coin: "BTC", size: "0.01", limit: { px: "60000", tif: "Gtc" } },
    };
    expect(canonicalIntent(order)).toBe(
      '{"action":"hl__place_order","botId":"b1","intent":{"coin":"BTC","limit":{"px":"60000","tif":"Gtc"},"size":"0.01"},"kind":"venue_write"}',
    );
    expect(await intentHashOf(order)).toBe(
      "0da89b8b3f1cf41f71db7199d0a9f068e9cbb314e2c4c1a0746e2ca235be9753",
    );
    const unscoped = {
      scope: null,
      kind: "venue_write",
      action: "hl__place_order",
      intent: [{ z: 1, a: 2 }],
    };
    expect(canonicalIntent(unscoped)).toBe(
      '{"action":"hl__place_order","botId":null,"intent":[{"a":2,"z":1}],"kind":"venue_write"}',
    );
    expect(await intentHashOf(unscoped)).toBe(
      "58d4cb39aa8120303249750c7f6a1687ee241ba4b1db13c1b75cb167a4395806",
    );
  });
});

describe("种类声明的动作覆盖", () => {
  const spec = {
    settleOn: ["mobile", "web"] as const,
    editable: false,
    actions: { start: { settleOn: ["mobile"] as const }, edit_me: { editable: true } },
  };

  it("覆盖优先，没覆盖的项沿用种类", () => {
    expect(settleOnOf(spec, "start")).toEqual(["mobile"]);
    expect(settleOnOf(spec, "edit_me")).toEqual(["mobile", "web"]);
    expect(isEditable(spec, "edit_me")).toBe(true);
    expect(isEditable(spec, "start")).toBe(false);
  });
});

describe("线上 schema", () => {
  const projection = approvalProjectionSchema({
    kind: z.enum(["venue_write"]),
    reasonCode: z.enum(["per_trade_confirmation"]),
  });
  const valid = {
    ref: { authority: "bot", id: "a1" },
    kind: "venue_write",
    action: "hl__place_order",
    intent: { coin: "BTC" },
    preview: null,
    reasonCodes: ["per_trade_confirmation"],
    deadline: "2026-11-19T00:05:00.000Z",
    status: "pending",
    decidedBy: null,
    result: null,
    version: 0,
  };

  it("ApprovalProjection：正例过、未知种类 / 理由码 / authority / 多余键拒", () => {
    expect(projection.safeParse(valid).success).toBe(true);
    expect(projection.safeParse({ ...valid, kind: "external_write" }).success).toBe(false);
    expect(projection.safeParse({ ...valid, reasonCodes: ["nope"] }).success).toBe(false);
    expect(projection.safeParse({ ...valid, ref: { authority: "x", id: "a1" } }).success).toBe(
      false,
    );
    expect(projection.safeParse({ ...valid, extra: 1 }).success).toBe(false);
    expect(projection.safeParse({ ...valid, deadline: "soon" }).success).toBe(false);
  });

  const event = {
    ownerId: "o1",
    ref: { authority: "execution", id: "a1" },
    status: "executed",
    version: 3,
    decidedBy: "mobile",
    result: { ok: true },
  };

  it("ApprovalChangedEvent：正例（含不带 result）过", () => {
    expect(approvalChangedEventSchema.safeParse(event).success).toBe(true);
    const { result: _result, ...withoutResult } = event;
    expect(approvalChangedEventSchema.safeParse(withoutResult).success).toBe(true);
    expect(approvalChangedEventSchema.safeParse({ ...event, decidedBy: null }).success).toBe(true);
  });

  it("ApprovalChangedEvent：反例拒", () => {
    expect(approvalChangedEventSchema.safeParse({ ...event, ownerId: "" }).success).toBe(false);
    expect(approvalChangedEventSchema.safeParse({ ...event, status: "done" }).success).toBe(false);
    expect(approvalChangedEventSchema.safeParse({ ...event, version: -1 }).success).toBe(false);
    expect(approvalChangedEventSchema.safeParse({ ...event, version: 1.5 }).success).toBe(false);
    expect(approvalChangedEventSchema.safeParse({ ...event, decidedBy: "sms" }).success).toBe(
      false,
    );
    expect(approvalChangedEventSchema.safeParse({ ...event, extra: 1 }).success).toBe(false);
  });
});
