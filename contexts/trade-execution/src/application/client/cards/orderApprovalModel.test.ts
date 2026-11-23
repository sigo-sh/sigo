import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import { orderApprovalsOf, orderReceiptCardsOf } from "./orderApprovalModel";

const INTENT = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "order",
  marketType: "perp",
  coin: "BTC",
  label: "BTC",
  side: "buy",
  size: null,
  notionalUsd: "300",
  orderType: "market",
  limitPx: null,
  tif: "Ioc",
  reduceOnly: false,
  tpTriggerPx: null,
  slTriggerPx: null,
  closeFraction: null,
};
const PREVIEW = {
  asOf: "2026-10-31T00:00:00.000Z",
  markPx: "81726",
  price: "84177",
  size: "0.00367",
  notionalUsd: "299.93",
  adverseDeviationPct: "2.9990",
  leverage: 10,
  maxSize: "0.01226",
  tpTriggerPx: null,
  slTriggerPx: null,
};

function placeOrderPart(approvalId: string, intent: unknown = INTENT, tool = "hl__place_order") {
  return {
    type: `tool-${tool}`,
    toolCallId: "call_1",
    state: "output-available",
    // 入参故意写成另一份：卡读的是服务端的意图快照
    input: { coin: "ETH", side: "sell", size: "9", orderType: "market" },
    output: {
      status: "awaiting_approval",
      approvalId,
      kind: "venue_write",
      intent,
      preview: PREVIEW,
      reasonCodes: ["per_trade_confirmation"],
      deadline: "2026-10-31T00:05:00.000Z",
      duplicate: false,
      message: "…",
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
    action: "hl__place_order",
    intent: INTENT,
    status,
    result,
    resolvedAt: "2026-10-31T00:01:00.000Z",
  };
}

describe("orderApprovalsOf", () => {
  it("待确认：按意图 + 报价快照出卡（不读模型入参）", () => {
    const m = message([placeOrderPart("a1")]);
    expect(orderApprovalsOf(m, approvalIndexOf([m]))).toEqual([
      {
        toolCallId: "call_1",
        approvalId: "a1",
        intent: INTENT,
        preview: PREVIEW,
        deadline: "2026-10-31T00:05:00.000Z",
        auto: false,
        readThirdPartyText: false,
        taintSources: [],
        skillsInContext: [],
        executionTargets: [],
        confirmNotice: null,
        webhook: null,
        outcome: null,
        status: "pending",
        closePercent: null,
        closes: null,
      },
    ]);
  });

  it("为何要你确认（SIGLA-1835 / 1997）：授权未开 / 自定义端点 / 预算用完 → 卡上说明；其余理由码 → null", () => {
    const part = placeOrderPart("a1");
    const withReasons = (reasonCodes: string[]) => {
      const m = message([{ ...part, output: { ...part.output, reasonCodes } }]);
      return orderApprovalsOf(m, approvalIndexOf([m]))[0]?.confirmNotice;
    };
    expect(withReasons(["delegation_inactive", "routine_budget_exhausted"])).toBe(
      "delegation_inactive",
    );
    expect(withReasons(["routine_budget_exhausted"])).toBe("budget_exhausted");
    expect(withReasons(["routine_not_opted_in"])).toBeNull();
    // SIGLA-1997：自定义端点排在授权未开之后、预算之前
    expect(withReasons(["custom_endpoint", "routine_budget_exhausted"])).toBe("custom_endpoint");
    expect(withReasons(["delegation_inactive", "custom_endpoint"])).toBe("delegation_inactive");
    expect(withReasons(["per_trade_confirmation", "custom_endpoint"])).toBe("custom_endpoint");
    // SIGLA-2027：task 来源不可信排在授权未开之后、端点之前（它说明了「改过 task 就恢复」，比端点更具体）
    expect(withReasons(["tainted_context", "routine_task_untrusted", "custom_endpoint"])).toBe(
      "task_untrusted",
    );
    expect(withReasons(["delegation_inactive", "routine_task_untrusted"])).toBe(
      "delegation_inactive",
    );
    // SIG-80：Telegram 入口排在端点之前（它说明了「只能在手机确认」，比端点更具体）
    expect(withReasons(["per_trade_confirmation", "channel_entry", "custom_endpoint"])).toBe(
      "channel_entry",
    );
  });

  it("理由码带 tainted_context（上下文读过第三方文本，SIGLA-1834）→ 卡标 readThirdPartyText", () => {
    const part = placeOrderPart("a1");
    const tainted = message([
      {
        ...part,
        output: { ...part.output, reasonCodes: ["per_trade_confirmation", "tainted_context"] },
      },
    ]);
    expect(orderApprovalsOf(tainted, approvalIndexOf([tainted]))[0]?.readThirdPartyText).toBe(true);
  });

  it("状态取回执：成交带量与均价；没下成带原因码与可开量", () => {
    const filled = message([placeOrderPart("a1")]);
    const anchor = message(
      [],
      {
        approvalReceipts: [
          receipt("a1", "executed", {
            ok: true,
            status: "filled",
            filledSize: "0.00367",
            avgPx: "84177",
          }),
        ],
      },
      "m-2",
    );
    expect(orderApprovalsOf(filled, approvalIndexOf([filled, anchor]))[0]).toMatchObject({
      status: "filled",
      outcome: { filledSize: "0.00367", avgPx: "84177" },
    });
    const rejected = message(
      [],
      {
        approvalReceipts: [
          receipt("a1", "failed", { ok: false, error: "insufficient_margin", maxSize: "0.002" }),
        ],
      },
      "m-2",
    );
    expect(orderApprovalsOf(filled, approvalIndexOf([filled, rejected]))[0]).toMatchObject({
      status: "rejected",
      outcome: { failure: "insufficient_margin", maxSize: "0.002" },
    });
  });

  it("闸内自动执行（SIGLA-1833）：结论取 tool 输出、无 deadline、标 auto；有线程回执（驱逐后收口）时以回执为准", () => {
    const auto = (approvalStatus: string, result: unknown) => ({
      ...placeOrderPart("a2"),
      output: {
        status: "executed_within_policy",
        approvalId: "a2",
        kind: "venue_write",
        intent: INTENT,
        preview: PREVIEW,
        approvalStatus,
        result,
        message: "…",
      },
    });
    const filled = message([
      auto("executed", { ok: true, status: "filled", filledSize: "0.00367", avgPx: "84177" }),
    ]);
    expect(orderApprovalsOf(filled, approvalIndexOf([filled]))).toEqual([
      expect.objectContaining({
        approvalId: "a2",
        deadline: null,
        auto: true,
        status: "filled",
        outcome: { status: "filled", filledSize: "0.00367", avgPx: "84177" },
      }),
    ]);
    const failed = message([auto("failed", { ok: false, error: "daily_action_budget" })]);
    expect(orderApprovalsOf(failed, approvalIndexOf([failed]))[0]).toMatchObject({
      status: "rejected",
      outcome: { failure: "daily_action_budget" },
    });
    // 执行中被驱逐：tool 输出停在 approved，等线程回执
    const interrupted = message([auto("approved", null)]);
    const anchor = message(
      [],
      { approvalReceipts: [receipt("a2", "executed", { ok: true, status: "resting" })] },
      "m-2",
    );
    expect(orderApprovalsOf(interrupted, approvalIndexOf([interrupted]))[0]).toMatchObject({
      status: "pending",
      auto: true,
    });
    expect(orderApprovalsOf(interrupted, approvalIndexOf([interrupted, anchor]))[0]).toMatchObject({
      status: "resting",
    });
  });

  it("意图坏形状 → 不出卡", () => {
    const m = message([placeOrderPart("a1", { ...INTENT, side: "long" })]);
    expect(orderApprovalsOf(m, approvalIndexOf([m]))).toEqual([]);
  });
});

describe("orderReceiptCardsOf", () => {
  it("只出下单回执：拒绝 / 过期 / 挂单；提案回执跳过", () => {
    const m = message([], {
      approvalReceipts: [
        receipt("a1", "denied", null),
        receipt("a2", "expired", null),
        receipt("a3", "executed", { ok: true, status: "resting", oid: 1 }),
        { ...receipt("a4", "executed", null), action: "save_profile_entry" },
      ],
    });
    expect(orderReceiptCardsOf(m).map((card) => [card.approvalId, card.outcome.status])).toEqual([
      ["a1", "declined"],
      ["a2", "expired"],
      ["a3", "resting"],
    ]);
  });
});

describe("平仓卡（SIGLA-1836）", () => {
  const CLOSE = {
    ...INTENT,
    side: "sell",
    notionalUsd: null,
    reduceOnly: true,
    closeFraction: "0.5",
  };

  it("hl__close_position 与下单同一张卡：按意图（带 closeFraction）出卡、回执同样出", () => {
    const thread = [message([placeOrderPart("a-close", CLOSE, "hl__close_position")])];
    const [card] = orderApprovalsOf(thread[0]!, approvalIndexOf(thread));
    expect(card).toMatchObject({
      approvalId: "a-close",
      intent: { closeFraction: "0.5", reduceOnly: true, side: "sell" },
      status: "pending",
      closePercent: "50",
      closes: "long",
    });
    const receipts = orderReceiptCardsOf(
      message([], {
        approvalReceipts: [
          { ...receipt("a-close", "expired", null), action: "hl__close_position", intent: CLOSE },
        ],
      }),
    );
    expect(receipts).toEqual([
      {
        approvalId: "a-close",
        intent: expect.objectContaining({ closeFraction: "0.5" }),
        outcome: { status: "expired" },
        closePercent: "50",
        closes: "long",
      },
    ]);
  });
});
