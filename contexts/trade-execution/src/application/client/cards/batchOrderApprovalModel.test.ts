import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import { batchOrderApprovalsOf, batchOrderReceiptCardsOf } from "./batchOrderApprovalModel";
import { orderApprovalsOf } from "./orderApprovalModel";

const LEG = {
  coin: "BTC",
  label: "BTC",
  side: "buy",
  size: "0.001",
  notionalUsd: null,
  orderType: "limit",
  limitPx: "99000",
  tif: "Gtc",
  reduceOnly: false,
};
const INTENT = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "order",
  marketType: "perp",
  orders: [
    LEG,
    { ...LEG, coin: "ETH", label: "ETH", side: "sell", size: "0.02", limitPx: "3010", tif: "Alo" },
  ],
};
const QUOTE = (price: string, size: string, notionalUsd: string) => ({
  asOf: "2026-10-31T00:00:00.000Z",
  markPx: price,
  price,
  size,
  notionalUsd,
  adverseDeviationPct: "0.0000",
  leverage: 20,
  maxSize: "1",
  tpTriggerPx: null,
  slTriggerPx: null,
});
const PREVIEW = {
  asOf: "2026-10-31T00:00:00.000Z",
  orders: [QUOTE("99000", "0.001", "99.00"), QUOTE("3010", "0.02", "60.20")],
  totalNotionalUsd: "159.20",
};

function part(approvalId: string, output: Record<string, unknown> = {}) {
  return {
    type: "tool-hl__place_orders",
    toolCallId: "call_1",
    state: "output-available",
    // 入参故意写成另一份：卡读的是服务端的意图快照
    input: { orders: [] },
    output: {
      status: "awaiting_approval",
      approvalId,
      kind: "venue_write",
      intent: INTENT,
      preview: PREVIEW,
      reasonCodes: ["per_trade_confirmation"],
      executionTargets: ["computer"],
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

function receipt(approvalId: string, status: string, result: unknown) {
  return {
    approvalId,
    kind: "venue_write",
    action: "hl__place_orders",
    intent: INTENT,
    status,
    result,
    resolvedAt: "2026-10-31T00:01:00.000Z",
  };
}

const PARTIAL = {
  ok: true,
  orders: [
    {
      ok: true,
      status: "resting",
      oid: 1,
      cloid: "0x1",
      quote: QUOTE("99000", "0.001", "99.00"),
      message: "",
    },
    {
      ok: false,
      error: "post_only_would_match",
      cloid: "0x2",
      quote: QUOTE("3010", "0.02", "60.20"),
      message: "",
    },
  ],
  quote: PREVIEW,
  message: "1 of 2 orders went through",
};

describe("batchOrderApprovalsOf", () => {
  it("待确认：按意图 + 逐笔报价出表格卡（合计 notional、来源行），不读模型入参", () => {
    const m = message([part("a1")]);
    expect(batchOrderApprovalsOf(m, approvalIndexOf([m]))).toEqual([
      {
        toolCallId: "call_1",
        approvalId: "a1",
        intent: INTENT,
        rows: [
          { leg: INTENT.orders[0], baseCoin: "BTC", quote: PREVIEW.orders[0], outcome: null },
          { leg: INTENT.orders[1], baseCoin: "ETH", quote: PREVIEW.orders[1], outcome: null },
        ],
        totalNotionalUsd: "159.20",
        deadline: "2026-10-31T00:05:00.000Z",
        auto: false,
        readThirdPartyText: false,
        taintSources: [],
        skillsInContext: [],
        executionTargets: ["computer"],
        confirmNotice: null,
        webhook: null,
        status: "pending",
        failure: null,
        tally: null,
      },
    ]);
    // 单笔下单卡不认它
    expect(orderApprovalsOf(m, approvalIndexOf([m]))).toEqual([]);
  });

  it("批准后部分成功：状态 sent，逐笔结论 + 计数（挂上 / 被拒带原因码）", () => {
    const m = message([part("a1")], {
      approvalReceipts: [receipt("a1", "executed", PARTIAL)],
    });
    const [card] = batchOrderApprovalsOf(m, approvalIndexOf([m]));
    expect(card).toMatchObject({
      status: "sent",
      tally: { sent: 2, placed: 1, rejected: 1, unknown: 0 },
      rows: [
        { outcome: { status: "resting" } },
        { outcome: { status: "rejected", failure: "post_only_would_match" } },
      ],
    });
  });

  it("一笔都没成但发出了（全拒 / 未知）：仍是 sent，未知按 unknown 计", () => {
    const m = message([part("a1")], {
      approvalReceipts: [
        receipt("a1", "failed", {
          ok: false,
          error: "order_rejected",
          orders: [
            { ok: false, error: "submission_unresolved", cloid: "0x1", quote: null, message: "" },
            {
              ok: false,
              error: "insufficient_margin",
              maxSize: "0.01",
              cloid: "0x2",
              quote: null,
              message: "",
            },
          ],
          quote: PREVIEW,
          message: "",
        }),
      ],
    });
    const [card] = batchOrderApprovalsOf(m, approvalIndexOf([m]));
    expect(card).toMatchObject({
      status: "sent",
      tally: { sent: 2, placed: 0, rejected: 1, unknown: 1 },
      rows: [
        { quote: PREVIEW.orders[0], outcome: { status: "unknown" } },
        { outcome: { status: "rejected", failure: "insufficient_margin", maxSize: "0.01" } },
      ],
    });
  });

  it("整批没发（重跑闸不过）：状态 failed + 整批原因码；拒绝 / 过期照常", () => {
    const failed = message([part("a1")], {
      approvalReceipts: [
        receipt("a1", "failed", {
          ok: false,
          error: "price_moved",
          orders: null,
          quote: null,
          message: "",
        }),
      ],
    });
    expect(batchOrderApprovalsOf(failed, approvalIndexOf([failed]))[0]).toMatchObject({
      status: "failed",
      failure: "price_moved",
      tally: null,
      totalNotionalUsd: "159.20",
    });
    const declined = message([part("a1")], {
      approvalReceipts: [receipt("a1", "denied", null)],
    });
    expect(batchOrderApprovalsOf(declined, approvalIndexOf([declined]))[0]).toMatchObject({
      status: "declined",
    });
  });

  it("闸内自动执行：结论取即时输出，不出确认按钮", () => {
    const m = message([
      part("a1", {
        status: "executed_within_policy",
        approvalStatus: "executed",
        deadline: undefined,
        result: PARTIAL,
      }),
    ]);
    expect(batchOrderApprovalsOf(m, approvalIndexOf([m]))[0]).toMatchObject({
      auto: true,
      deadline: null,
      status: "sent",
    });
  });

  it("坏形状不出卡：意图缺笔字段 / 报价笔数对不上时行报价为 null", () => {
    const bad = message([part("a1", { intent: { ...INTENT, orders: [{ coin: "BTC" }] } })]);
    expect(batchOrderApprovalsOf(bad, approvalIndexOf([bad]))).toEqual([]);
    const short = message([part("a1", { preview: { ...PREVIEW, orders: [PREVIEW.orders[0]] } })]);
    expect(batchOrderApprovalsOf(short, approvalIndexOf([short]))[0]).toMatchObject({
      rows: [{ quote: null }, { quote: null }],
      totalNotionalUsd: null,
    });
  });
});

describe("batchOrderReceiptCardsOf", () => {
  it("回执卡：逐笔结论（行报价取执行结果），只认 hl__place_orders", () => {
    const m = message([], {
      approvalReceipts: [
        receipt("a1", "executed", PARTIAL),
        { ...receipt("a2", "expired", null), action: "hl__place_order" },
      ],
    });
    expect(batchOrderReceiptCardsOf(m)).toMatchObject([
      {
        approvalId: "a1",
        status: "sent",
        totalNotionalUsd: "159.20",
        tally: { placed: 1, rejected: 1 },
        rows: [{ quote: { price: "99000" } }, { quote: { price: "3010" } }],
      },
    ]);
  });
});
