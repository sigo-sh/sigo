import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import { positionTpslApprovalsOf, positionTpslReceiptCardsOf } from "./positionTpslApprovalModel";

const INTENT = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "position_tpsl",
  coin: "ETH",
  asset: 4,
  label: "ETH",
  side: "sell",
  tpTriggerPx: null,
  sl: { kind: "trailing", retracement: { kind: "pct", value: "2" }, activationPx: "2353.8" },
  replaces: [{ oid: 9, slot: "sl", orderType: "Stop Market", triggerPx: "2017" }],
};
const PREVIEW = {
  asOf: "t",
  markPx: "2241.7",
  entryPx: "2240",
  positionSize: "0.0107",
  tpTriggerPx: null,
  slTriggerPx: null,
  activationPx: "2353.8",
};

function part(output: Record<string, unknown> = {}) {
  return {
    type: "tool-hl__set_position_tpsl",
    toolCallId: "call_1",
    state: "output-available",
    input: {},
    output: {
      status: "awaiting_approval",
      approvalId: "a-1",
      kind: "venue_write",
      intent: INTENT,
      preview: PREVIEW,
      reasonCodes: ["per_trade_confirmation"],
      deadline: "2026-10-31T00:05:00.000Z",
      duplicate: false,
      message: "…",
      ...output,
    },
  };
}

function message(parts: unknown[], metadata?: unknown): UIMessage {
  return {
    id: "m-1",
    role: "assistant",
    parts,
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

const RESULT = {
  ok: true,
  legs: [{ slot: "sl", kind: "trailing", status: "placed", oid: 64164592857, hlMessage: null }],
  replaced: [{ oid: 9, status: "cancelled" }],
  quote: PREVIEW,
  message: "…",
};

describe("positionTpslApprovalsOf", () => {
  it("待确认：意图（trailing + 要替换的旧单）+ 预览出卡", () => {
    const thread = [message([part()])];
    expect(positionTpslApprovalsOf(thread[0]!, approvalIndexOf(thread))).toEqual([
      expect.objectContaining({
        status: "pending",
        intent: expect.objectContaining({ sl: INTENT.sl, replaces: INTENT.replaces }),
        preview: PREVIEW,
        outcome: null,
      }),
    ]);
  });

  it("回执：逐腿 + 旧单结论；tp 和 sl 都没有的坏意图不出卡", () => {
    const done = [
      message([part()], {
        approvalReceipts: [
          {
            approvalId: "a-1",
            kind: "venue_write",
            action: "hl__set_position_tpsl",
            intent: INTENT,
            status: "executed",
            result: RESULT,
            resolvedAt: "x",
          },
        ],
      }),
    ];
    expect(positionTpslApprovalsOf(done[0]!, approvalIndexOf(done))[0]?.outcome).toEqual({
      status: "done",
      legs: RESULT.legs,
      replaced: RESULT.replaced,
    });
    expect(positionTpslReceiptCardsOf(done[0]!)).toMatchObject([
      { approvalId: "a-1", outcome: { status: "done" } },
    ]);
    const broken = [message([part({ intent: { ...INTENT, sl: null } })])];
    expect(positionTpslApprovalsOf(broken[0]!, approvalIndexOf(broken))).toEqual([]);
  });
});
