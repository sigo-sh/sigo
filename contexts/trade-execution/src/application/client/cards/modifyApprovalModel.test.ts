import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import { modifyApprovalsOf, modifyReceiptCardsOf } from "./modifyApprovalModel";

const TARGET = {
  oid: 11,
  marketType: "perp",
  coin: "ETH",
  asset: 4,
  label: "ETH",
  side: "buy",
  orderType: "Limit",
  kind: "limit",
  tpsl: null,
  isMarket: false,
  reduceOnly: false,
  isPositionTpsl: false,
  cloid: null,
  from: { limitPx: "1789.30", size: "0.0112", triggerPx: null },
  to: { limitPx: "1744.53", size: null, triggerPx: null },
};
const INTENT = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "modify",
  targets: [TARGET],
};
const PREVIEW = {
  asOf: "t",
  rows: [{ oid: 11, markPx: "2237", limitPx: "1744.5", size: "0.0112", triggerPx: null }],
  addedNotionalUsd: "0.00",
  maxOrderNotionalUsd: "19.54",
  leverage: 20,
};

function part(approvalId: string, output: Record<string, unknown> = {}) {
  return {
    type: "tool-hl__modify_order",
    toolCallId: "call_1",
    state: "output-available",
    input: {},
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

function message(parts: unknown[], metadata?: unknown): UIMessage {
  return {
    id: "m-1",
    role: "assistant",
    parts,
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

const receipt = (status: string, result: unknown) => ({
  approvalId: "a-1",
  kind: "venue_write",
  action: "hl__modify_order",
  intent: INTENT,
  status,
  result,
  resolvedAt: "x",
});

describe("modifyApprovalsOf", () => {
  it("待确认：逐笔「原值 → 报价里的 wire 值」", () => {
    const thread = [message([part("a-1")])];
    const [card] = modifyApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card).toMatchObject({ approvalId: "a-1", status: "pending", auto: false });
    expect(card?.rows).toEqual([
      {
        oid: 11,
        label: "ETH",
        direction: "long",
        target: TARGET,
        changes: [{ field: "limitPx", from: "1789.3", to: "1744.5" }],
        outcome: null,
      },
    ]);
  });

  it("回执逐笔：改成 / 被拒且原单已撤；failed → 原因码；坏意图不出卡", () => {
    const targets = [
      {
        oid: 11,
        status: "rejected_cancelled",
        newOid: null,
        hlMessage: "Error placing new order during modify: Insufficient margin to place order.",
        hlStatus: "canceled",
      },
    ];
    const done = [
      message([part("a-1")], {
        approvalReceipts: [
          receipt("executed", { ok: true, targets, quote: PREVIEW, message: "…" }),
        ],
      }),
    ];
    expect(modifyApprovalsOf(done[0]!, approvalIndexOf(done))[0]).toMatchObject({
      status: "done",
      rows: [{ outcome: targets[0] }],
    });
    const failed = [
      message([part("a-1")], {
        approvalReceipts: [
          receipt("failed", {
            ok: false,
            error: "price_moved",
            targets: null,
            quote: null,
            message: "…",
          }),
        ],
      }),
    ];
    expect(modifyApprovalsOf(failed[0]!, approvalIndexOf(failed))[0]?.outcome).toEqual({
      status: "rejected",
      failure: "price_moved",
      targets: [],
    });
    const broken = [
      message([part("a-2", { intent: { ...INTENT, targets: [{ ...TARGET, side: "up" }] } })]),
    ];
    expect(modifyApprovalsOf(broken[0]!, approvalIndexOf(broken))).toEqual([]);
  });

  it("回执卡：几笔里改成几笔", () => {
    const cards = modifyReceiptCardsOf(
      message([], {
        approvalReceipts: [
          receipt("executed", {
            ok: true,
            targets: [{ oid: 11, status: "modified", newOid: 12, hlMessage: null, hlStatus: null }],
            quote: PREVIEW,
            message: "…",
          }),
        ],
      }),
    );
    expect(cards).toMatchObject([
      { approvalId: "a-1", total: 1, modified: 1, outcome: { status: "done" } },
    ]);
  });
});
