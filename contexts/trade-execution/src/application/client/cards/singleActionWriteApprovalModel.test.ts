import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import {
  singleActionWriteApprovalsOf,
  singleActionWriteReceiptCardsOf,
} from "./singleActionWriteApprovalModel";

const BASE = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  coin: "ETH",
  asset: 4,
  label: "ETH",
};
const TWAP_INTENT = {
  ...BASE,
  action: "twap",
  marketType: "perp",
  side: "buy",
  size: null,
  notionalUsd: "150",
  minutes: 30,
  randomize: false,
  reduceOnly: false,
};
const TWAP_PREVIEW = {
  asOf: "t",
  markPx: "2240",
  size: "0.0669",
  notionalUsd: "149.86",
  suborders: 61,
  suborderSize: "0.0044",
  leverage: 20,
};
const MARGIN_INTENT = {
  ...BASE,
  action: "isolated_margin",
  positionSide: "long",
  amountUsd: "-3",
  targetLeverage: null,
};
const MARGIN_PREVIEW = {
  asOf: "t",
  markPx: "2240.8",
  positionSize: "0.0268",
  positionValueUsd: "60.05",
  amountUsd: "-3.00",
  marginUsd: "16.98",
  newMarginUsd: "13.98",
  liquidationPx: "1639.88",
  newLiquidationPx: "1754.1",
  newLiquidationDistancePct: "21.7198",
  effectiveLeverage: "3.54",
  newEffectiveLeverage: "4.30",
};
const LEVERAGE_INTENT = { ...BASE, action: "leverage", leverage: 10, marginMode: "isolated" };

function part(
  tool: string,
  toolCallId: string,
  approvalId: string,
  intent: unknown,
  preview: unknown,
) {
  return {
    type: `tool-${tool}`,
    toolCallId,
    state: "output-available",
    input: {},
    output: {
      status: "awaiting_approval",
      approvalId,
      kind: "venue_write",
      intent,
      preview,
      reasonCodes: ["per_trade_confirmation"],
      deadline: "2026-10-31T00:05:00.000Z",
      duplicate: false,
      message: "…",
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

const PARTS = [
  part("hl__set_leverage", "c1", "a-1", LEVERAGE_INTENT, {
    asOf: "t",
    markPx: "2240",
    maxLeverage: 25,
    currentLeverage: 5,
    currentMarginMode: "isolated",
    positionSize: null,
  }),
  part("hl__place_twap", "c2", "a-2", TWAP_INTENT, TWAP_PREVIEW),
  part("hl__adjust_isolated_margin", "c3", "a-3", MARGIN_INTENT, MARGIN_PREVIEW),
];

describe("singleActionWriteApprovalsOf", () => {
  it("三种 kind 各出一张卡，按消息里的先后；待确认无结论", () => {
    const thread = [message(PARTS)];
    const cards = singleActionWriteApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(cards.map((card) => card.kind)).toEqual(["leverage", "twap", "isolated_margin"]);
    expect(cards[1]).toMatchObject({ status: "pending", preview: TWAP_PREVIEW, outcome: null });
    expect(cards[2]).toMatchObject({ preview: MARGIN_PREVIEW });
  });

  it("回执：TWAP 带 twapId、保证金带回读值、杠杆带新设置；失败码收口；坏意图不出卡", () => {
    const receipt = (
      approvalId: string,
      action: string,
      intent: unknown,
      status: string,
      result: unknown,
    ) => ({
      approvalId,
      kind: "venue_write",
      action,
      intent,
      status,
      result,
      resolvedAt: "x",
    });
    const done = [
      message(PARTS, {
        approvalReceipts: [
          receipt("a-2", "hl__place_twap", TWAP_INTENT, "executed", {
            ok: true,
            status: "running",
            twapId: 19797,
          }),
          receipt("a-3", "hl__adjust_isolated_margin", MARGIN_INTENT, "failed", {
            ok: false,
            error: "insufficient_margin",
          }),
          receipt("a-1", "hl__set_leverage", LEVERAGE_INTENT, "executed", {
            ok: true,
            leverage: 10,
            marginMode: "isolated",
          }),
        ],
      }),
    ];
    const cards = singleActionWriteApprovalsOf(done[0]!, approvalIndexOf(done));
    expect(cards[1]!.outcome).toMatchObject({ status: "done", twapId: 19797 });
    expect(cards[2]!.outcome).toMatchObject({ status: "rejected", failure: "insufficient_margin" });
    expect(cards[0]!.outcome).toMatchObject({
      status: "done",
      leverage: 10,
      marginMode: "isolated",
    });
    expect(singleActionWriteReceiptCardsOf(done[0]!).map((card) => card.kind)).toEqual([
      "twap",
      "isolated_margin",
      "leverage",
    ]);
    const broken = [
      message([part("hl__place_twap", "c9", "a-9", { ...TWAP_INTENT, size: "1" }, TWAP_PREVIEW)]),
    ];
    expect(singleActionWriteApprovalsOf(broken[0]!, approvalIndexOf(broken))).toEqual([]);
  });
});
