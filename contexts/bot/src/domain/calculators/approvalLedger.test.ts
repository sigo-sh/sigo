import { describe, expect, it } from "vitest";

import type { ApprovalStatus } from "@sigla/approval-protocol";

import type { Approval } from "../entities/approval";
import {
  APPROVAL_LEDGER_RECEIPT_LIMIT,
  approvalLedgerText,
  EMPTY_APPROVAL_LEDGER,
  nextApprovalLedger,
} from "./approvalLedger";

function approval(id: string, status: ApprovalStatus, overrides: Partial<Approval> = {}): Approval {
  const resolved = status !== "pending" && status !== "approved";
  return {
    id,
    botId: "b1",
    sourceDeploymentId: null,
    kind: "persistent_change",
    action: "propose_routine",
    intentHash: "h",
    intent: { name: `routine ${id}` },
    preview: null,
    sourceRunId: null,
    sourceToolCallId: `call_${id}`,
    reasonCodes: ["persistent_change"],
    taintSources: [],
    skillsInContext: [],
    deadline: Date.parse("2026-11-02T00:00:00.000Z"),
    status,
    result: status === "executed" ? { ok: true } : null,
    decidedBy: resolved ? "web" : null,
    receiptAfterMessageId: resolved ? `anchor_${id}` : null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    resolvedAt: resolved ? `2026-11-01T00:${id.padStart(2, "0")}:00.000Z` : null,
    ...overrides,
  };
}

describe("nextApprovalLedger", () => {
  it("锚点搬走的回执进台账（意图取表里的），调用搬走的待审批项进台账；调用还在热尾的不进", () => {
    const ledger = nextApprovalLedger({
      previous: EMPTY_APPROVAL_LEDGER,
      movedAnchorApprovals: [approval("1", "executed", { intent: { name: "edited" } })],
      unresolved: [approval("2", "pending"), approval("3", "pending")],
      movedToolCallIds: new Set(["call_2"]),
    });
    expect(ledger.receipts).toEqual([
      expect.objectContaining({ approvalId: "1", intent: { name: "edited" }, status: "executed" }),
    ]);
    expect(ledger.pending).toEqual([
      {
        approvalId: "2",
        kind: "persistent_change",
        action: "propose_routine",
        intent: { name: "routine 2" },
        deadline: "2026-11-02T00:00:00.000Z",
      },
    ]);
  });

  it("跨压缩：上一版的回执保留，按结算先后只留最近 N 条；上一版的待审批项已结算就移出，还没结算就留着", () => {
    const first = nextApprovalLedger({
      previous: EMPTY_APPROVAL_LEDGER,
      movedAnchorApprovals: ["1", "2", "3"].map((id) => approval(id, "denied")),
      unresolved: [approval("9", "pending"), approval("8", "approved")],
      movedToolCallIds: new Set(["call_9", "call_8"]),
    });
    const second = nextApprovalLedger({
      previous: first,
      movedAnchorApprovals: ["4", "5", "6", "7"].map((id) => approval(id, "executed")),
      // 9 已结算（回执锚点还在热尾，原地可见），8 还在执行
      unresolved: [approval("8", "approved")],
      movedToolCallIds: new Set(),
    });
    expect(second.receipts.map((receipt) => receipt.approvalId)).toEqual(
      ["3", "4", "5", "6", "7"].slice(-APPROVAL_LEDGER_RECEIPT_LIMIT),
    );
    expect(second.pending.map((entry) => entry.approvalId)).toEqual(["8"]);
  });

  it("同一张回执重复出现只留一份", () => {
    const first = nextApprovalLedger({
      previous: EMPTY_APPROVAL_LEDGER,
      movedAnchorApprovals: [approval("1", "executed")],
      unresolved: [],
      movedToolCallIds: new Set(),
    });
    const again = nextApprovalLedger({
      previous: first,
      movedAnchorApprovals: [approval("1", "executed")],
      unresolved: [],
      movedToolCallIds: new Set(),
    });
    expect(again.receipts).toHaveLength(1);
  });
});

describe("approvalLedgerText", () => {
  it("空台账 → null（不前置）", () => {
    expect(approvalLedgerText(EMPTY_APPROVAL_LEDGER, "2026-11-03T00:00:00.000Z")).toBeNull();
  });

  it("回执带意图与结算时刻，待审批项带意图与 deadline，说明快照时刻与出处", () => {
    const text = approvalLedgerText(
      nextApprovalLedger({
        previous: EMPTY_APPROVAL_LEDGER,
        movedAnchorApprovals: [approval("1", "executed", { intent: { name: "BTC 55k" } })],
        unresolved: [approval("2", "pending")],
        movedToolCallIds: new Set(["call_2"]),
      }),
      "2026-11-03T00:00:00.000Z",
    )!;
    expect(text).toContain("[Approval ledger, recorded by the app (not written by the user)]");
    expect(text).toContain("2026-11-03T00:00:00.000Z");
    expect(text).toContain('Intent: {"name":"BTC 55k"}');
    expect(text).toContain("approval 1");
    expect(text).toContain("2026-11-01T00:01:00.000Z");
    expect(text).toContain("approval 2");
    expect(text).toContain('Intent: {"name":"routine 2"}');
    expect(text).toContain("Deadline: 2026-11-02T00:00:00.000Z");
  });
});
