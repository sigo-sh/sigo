import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import { cancelApprovalsOf, cancelReceiptCardsOf } from "./cancelApprovalModel";

const INTENT = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "cancel",
  selection: "all",
  coinFilter: null,
  targets: [
    { kind: "order", marketType: "perp", coin: "BTC", asset: 0, oid: 11 },
    { kind: "twap", marketType: "perp", coin: "BTC", asset: 0, twapId: 7 },
  ],
};
const PREVIEW = {
  asOf: "2026-10-31T00:00:00.000Z",
  rows: [
    {
      kind: "order",
      id: 11,
      marketType: "perp",
      label: "BTC",
      side: "buy",
      orderType: "Limit",
      limitPx: "90000",
      triggerPx: null,
      size: "0.001",
      reduceOnly: false,
    },
    {
      kind: "twap",
      id: 7,
      marketType: "perp",
      label: "BTC",
      side: "sell",
      orderType: null,
      limitPx: null,
      triggerPx: null,
      size: "0.01",
      reduceOnly: false,
    },
  ],
};

function cancelPart(approvalId: string, output: Record<string, unknown> = {}) {
  return {
    type: "tool-hl__cancel_orders",
    toolCallId: "call_1",
    state: "output-available",
    input: { all: true },
    output: {
      status: "awaiting_approval",
      approvalId,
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

function message(parts: unknown[], metadata?: unknown, id = "m-1"): UIMessage {
  return {
    id,
    role: "assistant",
    parts,
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

const RESULT = {
  ok: true,
  targets: [
    { kind: "order", id: 11, status: "cancelled", filledSize: "0.0004", hlStatus: "canceled" },
    { kind: "twap", id: 7, status: "filled", filledSize: "0.01", hlStatus: "finished" },
  ],
  message: "…",
};

describe("cancelApprovalsOf", () => {
  it("待确认：按意图快照 + 预览行出卡", () => {
    const thread = [message([cancelPart("a-1")])];
    const [card] = cancelApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card).toMatchObject({
      approvalId: "a-1",
      status: "pending",
      auto: false,
      intent: { selection: "all", targets: [{ oid: 11 }, { twapId: 7 }] },
      preview: { rows: [{ id: 11 }, { id: 7 }] },
    });
  });

  it("回执 executed → done + 逐笔结论；failed → rejected + 原因码；坏意图不出卡", () => {
    const done = [
      message([cancelPart("a-1")], {
        approvalReceipts: [
          {
            approvalId: "a-1",
            kind: "venue_write",
            action: "hl__cancel_orders",
            intent: INTENT,
            status: "executed",
            result: RESULT,
            resolvedAt: "x",
          },
        ],
      }),
    ];
    const [card] = cancelApprovalsOf(done[0]!, approvalIndexOf(done));
    expect(card?.outcome).toEqual({ status: "done", targets: RESULT.targets });
    // 卡行按 (kind, id) 配预览与结论；撤前部分成交单列
    expect(card?.rows).toEqual([
      {
        kind: "order",
        id: 11,
        label: "BTC",
        detail: PREVIEW.rows[0],
        outcome: RESULT.targets[0],
        partialFillSize: "0.0004",
      },
      {
        kind: "twap",
        id: 7,
        label: "BTC",
        detail: PREVIEW.rows[1],
        outcome: RESULT.targets[1],
        partialFillSize: null,
      },
    ]);
    const auto = [
      message([
        cancelPart("a-2", {
          status: "executed_within_policy",
          deadline: undefined,
          approvalStatus: "failed",
          result: { ok: false, error: "kill_switch", targets: null, message: "…" },
        }),
      ]),
    ];
    expect(cancelApprovalsOf(auto[0]!, approvalIndexOf(auto))[0]).toMatchObject({
      auto: true,
      status: "rejected",
      outcome: { failure: "kill_switch", targets: [] },
    });
    const broken = [message([cancelPart("a-3", { intent: { ...INTENT, targets: [] } })])];
    expect(cancelApprovalsOf(broken[0]!, approvalIndexOf(broken))).toEqual([]);
  });

  it("回执卡只认撤单", () => {
    const cards = cancelReceiptCardsOf(
      message([], {
        approvalReceipts: [
          {
            approvalId: "a-1",
            kind: "venue_write",
            action: "hl__cancel_orders",
            intent: INTENT,
            status: "denied",
            result: null,
            resolvedAt: "x",
          },
          {
            approvalId: "a-2",
            kind: "venue_write",
            action: "hl__place_order",
            intent: {},
            status: "denied",
            result: null,
            resolvedAt: "x",
          },
        ],
      }),
    );
    expect(cards).toEqual([
      {
        approvalId: "a-1",
        intent: expect.objectContaining({ action: "cancel" }),
        outcome: { status: "declined", targets: [] },
        total: 2,
        cancelled: 0,
      },
    ]);
  });
});
