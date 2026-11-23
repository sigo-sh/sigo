import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import {
  connectionGrantProposalsOf,
  connectionGrantReceiptCardsOf,
} from "./connectionGrantProposalModel";

function message(parts: unknown[], metadata?: unknown, id = "m-1"): UIMessage {
  return {
    id,
    role: "assistant",
    parts,
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

/** 新范式：tool 即时输出 `awaiting_approval`，意图快照在输出里（入参故意写成另一份，证明卡读的是快照）。 */
function awaiting(
  approvalId: string,
  intent: unknown,
  toolCallId = "call_1",
  tool = "save_profile_entry",
) {
  return {
    type: `tool-${tool}`,
    toolCallId,
    state: "output-available",
    input: { body: "  model's raw input  " },
    output: {
      status: "awaiting_approval",
      approvalId,
      kind: "persistent_change",
      intent,
      reasonCodes: ["persistent_change"],
      deadline: "2026-11-01T00:00:00.000Z",
      duplicate: false,
      message: "…",
    },
  };
}

/** 画像写入的意图快照（`ProfileWriteIntent`，SIGLA-2022）。 */
const add = (body: unknown) => ({ op: "add", body, origin: "inferred" });

function receipt(
  approvalId: string,
  status: string,
  result: unknown = null,
  intent: unknown = add("Mostly trades BTC"),
  action = "save_profile_entry",
) {
  return {
    approvalId,
    kind: "persistent_change",
    action,
    intent,
    status,
    result,
    resolvedAt: "2026-10-31T00:01:00.000Z",
  };
}

describe("connectionGrantProposalsOf：propose_connection_grant（SIGLA-2396）", () => {
  const GRANT_INTENT = {
    connectionId: "0b6f3a52-6f0e-4f3b-9a51-2f1f3f1f3f1f",
    connectorId: "google_calendar",
    title: "Google Calendar",
    alias: "work",
    externalAccount: "alice@corp.com",
    before: { level: "read", writeMode: "ask" },
    after: { level: "write", writeMode: "ask" },
    reason: "To add the standup to your calendar",
  };
  const GRANT = {
    connectionId: GRANT_INTENT.connectionId,
    connectorId: "google_calendar",
    title: "Google Calendar",
    alias: "work",
    externalAccount: "alice@corp.com",
    upgrade: true,
    autoOwn: false,
    reason: "To add the standup to your calendar",
  };
  const grantCard = (intent: unknown, ...receipts: unknown[]) =>
    connectionGrantProposalsOf(
      message([awaiting("g1", intent, "call_g", "propose_connection_grant")]),
      approvalIndexOf([
        message([awaiting("g1", intent, "call_g", "propose_connection_grant")]),
        message([], { approvalReceipts: receipts }, "m-2"),
      ]),
    )[0];

  it("待确认：连接快照与理由按意图给出；只读升 Write = upgrade，切 auto_own = autoOwn", () => {
    expect(grantCard(GRANT_INTENT)).toMatchObject({
      tool: "propose_connection_grant",
      status: "pending",
      approvalId: "g1",
      grant: GRANT,
    });
    expect(
      grantCard({
        ...GRANT_INTENT,
        before: { level: "write", writeMode: "ask" },
        after: { level: "write", writeMode: "auto_own" },
      }),
    ).toMatchObject({ grant: { upgrade: false, autoOwn: true } });
  });

  it("批准后被拒：连接不可用 / 缺授权是 rejected + 原因码；生效：saved；回执卡带连接", () => {
    for (const error of ["connection_unavailable", "needs_authorization"]) {
      const failed = receipt(
        "g1",
        "failed",
        { ok: false, error },
        GRANT_INTENT,
        "propose_connection_grant",
      );
      expect(grantCard(GRANT_INTENT, failed)).toMatchObject({
        status: "rejected",
        rejection: error,
      });
    }
    const executed = receipt(
      "g1",
      "executed",
      { ok: true },
      GRANT_INTENT,
      "propose_connection_grant",
    );
    expect(grantCard(GRANT_INTENT, executed)?.status).toBe("saved");
    expect(connectionGrantReceiptCardsOf(message([], { approvalReceipts: [executed] }))).toEqual([
      { approvalId: "g1", tool: "propose_connection_grant", status: "saved", grant: GRANT },
    ]);
  });

  it("意图坏形状（改后不是 Write / 缺别名）：不出卡", () => {
    expect(
      grantCard({ ...GRANT_INTENT, after: { level: "read", writeMode: "ask" } }),
    ).toBeUndefined();
    expect(grantCard({ ...GRANT_INTENT, alias: "" })).toBeUndefined();
  });
});
