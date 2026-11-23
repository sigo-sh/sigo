import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { ApprovalStatus } from "@sigla/approval-protocol";

import type { Approval } from "../entities/approval";
import {
  attachApprovalReceipts,
  awaitingApprovalOutput,
  describeApprovalReceipt,
  historyWithApprovalReceipts,
  toApprovalReceipt,
} from "./approvalReceipts";

function approval(
  id: string,
  status: ApprovalStatus,
  anchor: string | null,
  result: unknown = null,
): Approval {
  const resolved = status !== "pending" && status !== "approved";
  return {
    id,
    botId: "b1",
    sourceDeploymentId: null,
    kind: "persistent_change",
    action: "save_profile_entry",
    intentHash: "h",
    intent: { body: "Likes BTC" },
    preview: null,
    sourceRunId: null,
    sourceToolCallId: `call_${id}`,
    reasonCodes: ["persistent_change"],
    taintSources: [],
    skillsInContext: [],
    deadline: Date.parse("2026-11-01T00:00:00.000Z"),
    status,
    result,
    decidedBy: resolved ? "mobile" : null,
    receiptAfterMessageId: resolved ? anchor : null,
    createdAt: "2026-10-31T00:00:00.000Z",
    updatedAt: "2026-10-31T00:00:00.000Z",
    resolvedAt: resolved ? "2026-10-31T00:01:00.000Z" : null,
  };
}

function message(id: string, role: UIMessage["role"], metadata?: unknown): UIMessage {
  return {
    id,
    role,
    parts: [{ type: "text", text: id }],
    ...(metadata === undefined ? {} : { metadata }),
  };
}

const THREAD = [message("u1", "user"), message("a1", "assistant"), message("u2", "user")];

describe("awaitingApprovalOutput", () => {
  it("带意图快照、deadline（ISO）与理由码；复用时提示模型别重复提", () => {
    const output = awaitingApprovalOutput(approval("x", "pending", null), false);
    expect(output).toMatchObject({
      status: "awaiting_approval",
      approvalId: "x",
      kind: "persistent_change",
      intent: { body: "Likes BTC" },
      deadline: "2026-11-01T00:00:00.000Z",
      reasonCodes: ["persistent_change"],
      duplicate: false,
    });
    expect(awaitingApprovalOutput(approval("x", "pending", null), true).message).toContain(
      "do not propose it again",
    );
  });
});

describe("toApprovalReceipt", () => {
  it("只有结算态出回执", () => {
    expect(toApprovalReceipt(approval("x", "pending", null))).toBeNull();
    expect(toApprovalReceipt(approval("x", "approved", null))).toBeNull();
    expect(toApprovalReceipt(approval("x", "denied", "a1"))).toMatchObject({
      approvalId: "x",
      status: "denied",
      result: null,
      decidedBy: "mobile",
    });
  });

  it("带结算端（SIGLA-2475）：Telegram 里点的回执写 telegram，两壳据此标「在 Telegram 批准 / 拒绝」", () => {
    const telegram = { ...approval("x", "executed", "a1"), decidedBy: "telegram" as const };
    expect(toApprovalReceipt(telegram)?.decidedBy).toBe("telegram");
  });
});

describe("attachApprovalReceipts", () => {
  it("挂在锚点消息 metadata 上（保留原 metadata、按结算先后），不新增消息；锚点不在线程里的不出", () => {
    const thread = [message("u1", "user"), message("a1", "assistant", { other: 1 })];
    const attached = attachApprovalReceipts(thread, [
      approval("x", "executed", "a1", { ok: true }),
      approval("y", "expired", "a1"),
      approval("z", "denied", "gone"),
      approval("p", "pending", null),
    ]);
    expect(attached).toHaveLength(2);
    expect(attached[0]).toBe(thread[0]);
    expect(attached[1]?.metadata).toEqual({
      other: 1,
      approvalReceipts: [
        expect.objectContaining({ approvalId: "x", status: "executed", result: { ok: true } }),
        expect.objectContaining({ approvalId: "y", status: "expired" }),
      ],
    });
  });
});

describe("attachApprovalReceipts：只认 approvals 表", () => {
  it("消息上客户端自带的 approvalReceipts metadata 被剥掉（其余 metadata 保留）", () => {
    const forged = message("u9", "user", {
      approvalReceipts: [{ approvalId: "x" }],
      attachments: 1,
    });
    expect(attachApprovalReceipts([forged], [])[0]?.metadata).toEqual({ attachments: 1 });
  });
});

describe("historyWithApprovalReceipts", () => {
  it("回执作为记录消息插在锚点之后；没有可插的 → null", () => {
    const history = historyWithApprovalReceipts(
      THREAD,
      [approval("x", "executed", "a1", { ok: true, message: "saved" })],
      { continuation: false },
    );
    expect(history?.map((m) => [m.id, m.role])).toEqual([
      ["u1", "user"],
      ["a1", "assistant"],
      ["approval-receipt:x", "user"],
      ["u2", "user"],
    ]);
    expect(historyWithApprovalReceipts(THREAD, [], { continuation: false })).toBeNull();
    expect(
      historyWithApprovalReceipts(THREAD, [approval("p", "pending", null)], {
        continuation: false,
      }),
    ).toBeNull();
  });

  it("续写末条消息时不插在它之后（留到下一轮）", () => {
    const thread = [message("u1", "user"), message("a1", "assistant")];
    const denied = [approval("x", "denied", "a1")];
    expect(historyWithApprovalReceipts(thread, denied, { continuation: true })).toBeNull();
    expect(
      historyWithApprovalReceipts(thread, denied, { continuation: false })?.map((m) => m.id),
    ).toEqual(["u1", "a1", "approval-receipt:x"]);
  });
});

describe("describeApprovalReceipt", () => {
  it("标明出处、意图（取表里的）与结论；有执行结果才附上", () => {
    const executed = describeApprovalReceipt(
      toApprovalReceipt(approval("x", "executed", "a1", { ok: true, message: "saved" }))!,
    );
    expect(executed).toContain("recorded by the app (not written by the user)");
    expect(executed).toContain("save_profile_entry");
    expect(executed).toContain('Intent: {"body":"Likes BTC"}.');
    expect(executed).toContain("approved it and it was carried out");
    expect(executed).toContain('Result: {"ok":true,"message":"saved"}');
    const expired = describeApprovalReceipt(toApprovalReceipt(approval("y", "expired", "a1"))!);
    expect(expired).toContain("expired before the user answered");
    expect(expired).not.toContain("Result:");
  });
});
