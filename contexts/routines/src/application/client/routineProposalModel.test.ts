import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import { routineProposalsOf, routineReceiptCardsOf } from "./routineProposalModel";

function message(parts: unknown[], metadata?: unknown, id = "m-1"): UIMessage {
  return {
    id,
    role: "assistant",
    parts,
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

/** Routine 提案的意图（存量卡 / 建审批失败的用例借它：入参与意图同形）。 */
const ROUTINE_INTENT = {
  name: "BTC 60k",
  task: "Explain the drop",
  trigger: {
    type: "condition",
    v: 1,
    intervalMin: 15,
    conditions: [{ kind: "price_cross", v: 1, coin: "BTC", direction: "below", price: "60000" }],
  },
  modelSlot: "check",
};

/** 单条消息自成线程（没有回执）。 */
const alone = (m: UIMessage) => approvalIndexOf([m]);
/** 单条消息，按它自己的线程出卡。 */
const cardsOf = (m: UIMessage) => routineProposalsOf(m, alone(m));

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

describe("routineProposalsOf：流式 / 建审批失败 / 存量卡", () => {
  it("流式中、非提案 tool、意图坏形状：不出卡；建审批失败（output-error）→ failed、照抄入参、答不了", () => {
    const base = { type: "tool-propose_routine", input: ROUTINE_INTENT };
    expect(
      cardsOf(
        message([
          { ...base, toolCallId: "c0", state: "input-streaming" },
          { ...base, toolCallId: "c1", state: "input-available" },
          { type: "tool-hl__get_markets", toolCallId: "c2", state: "output-available" },
          awaiting("a3", add(42), "c3"),
          { ...base, toolCallId: "c4", state: "output-error", errorText: "boom" },
          // 画像 tool 的入参不是意图形状（短 id 没解析成快照）：出错不出卡，模型自己说明
          {
            type: "tool-save_profile_entry",
            toolCallId: "c5",
            state: "output-error",
            input: { body: "x", origin: "user_stated" },
            errorText: "boom",
          },
        ]),
      ),
    ).toEqual([
      {
        toolCallId: "c4",
        approvalId: null,
        tool: "propose_routine",
        routine: {
          ...ROUTINE_INTENT,
          desktopNodeId: null,
          desktopNodeName: null,
          desktopNodeTrusted: false,
        },
        status: "failed",
        readThirdPartyText: false,
        taintSources: [],
        skillsInContext: [],
        inferred: false,
      },
    ]);
  });

  it.each([
    [{ state: "approval-requested", approval: { id: "x" } }, "expired"],
    [{ state: "approval-responded", approval: { id: "x", approved: true } }, "expired"],
    [{ state: "output-available", output: { ok: true, routineId: "r", name: "x" } }, "saved"],
    [{ state: "output-available", output: { ok: false, error: "unknown_coin" } }, "rejected"],
    [
      { state: "output-denied", approval: { id: "x", approved: false, reason: "superseded" } },
      "declined",
    ],
  ])("SIGLA-1831 之前的存量卡 %o → %s（无审批 id）", (extra, status) => {
    const [card] = cardsOf(
      message([{ type: "tool-propose_routine", toolCallId: "c", input: ROUTINE_INTENT, ...extra }]),
    );
    expect(card).toMatchObject({ approvalId: null, status });
  });
});

describe("routineProposalsOf：propose_routine（SIGLA-1661）", () => {
  const INTENT = {
    name: "BTC 60k",
    task: "Explain the drop",
    trigger: {
      type: "condition",
      v: 1,
      intervalMin: 15,
      conditions: [{ kind: "price_cross", v: 1, coin: "BTC", direction: "below", price: "60000" }],
    },
    modelSlot: "check",
  };

  it("待确认：名字 / task / 触发器 / 模型槽都按意图结构给出", () => {
    expect(cardsOf(message([awaiting("r1", INTENT, "call_r", "propose_routine")]))).toEqual([
      {
        toolCallId: "call_r",
        approvalId: "r1",
        tool: "propose_routine",
        status: "pending",
        readThirdPartyText: false,
        taintSources: [],
        skillsInContext: [],
        inferred: false,
        routine: {
          name: "BTC 60k",
          task: "Explain the drop",
          trigger: INTENT.trigger,
          modelSlot: "check",
          desktopNodeId: null,
          desktopNodeName: null,
          desktopNodeTrusted: false,
        },
      },
    ]);
  });

  it("批准后被拒：rejected + 原因码；建成：saved", () => {
    const card = message([awaiting("r1", INTENT, "call_r", "propose_routine")]);
    const settled = (r: unknown) =>
      routineProposalsOf(
        card,
        approvalIndexOf([card, message([], { approvalReceipts: [r] }, "m-2")]),
      )[0];
    expect(
      settled(
        receipt("r1", "failed", { ok: false, error: "unknown_coin" }, INTENT, "propose_routine"),
      ),
    ).toMatchObject({ status: "rejected", rejection: "unknown_coin" });
    expect(
      settled(receipt("r1", "executed", { ok: true }, INTENT, "propose_routine"))?.status,
    ).toBe("saved");
  });

  it("触发器解不出来（自由文本条件 / 坏 kind）：不出卡", () => {
    const bad = {
      ...INTENT,
      trigger: { type: "condition", v: 1, intervalMin: 15, conditions: ["BTC < 60k"] },
    };
    expect(cardsOf(message([awaiting("r1", bad, "call_r", "propose_routine")]))).toEqual([]);
  });
});

describe("routineProposalsOf：propose_routine_update（SIGLA-2018）", () => {
  const SCHEDULE = {
    type: "schedule",
    v: 1,
    cadence: "daily",
    time: "08:00",
    tz: "Asia/Shanghai",
  };
  const INTENT = {
    routineId: "rt-1",
    name: "Morning brief",
    before: { task: "Summarise the market.", trigger: SCHEDULE },
    after: { task: "Summarise the market. Leave memes out.", trigger: SCHEDULE },
  };
  const update = (r: unknown) => {
    const card = message([awaiting("u1", INTENT, "call_u", "propose_routine_update")]);
    return routineProposalsOf(
      card,
      approvalIndexOf([card, message([], { approvalReceipts: [r] }, "m-2")]),
    )[0];
  };

  it("待确认：改前改后两份全文都按意图快照给出", () => {
    expect(cardsOf(message([awaiting("u1", INTENT, "call_u", "propose_routine_update")]))).toEqual([
      {
        toolCallId: "call_u",
        approvalId: "u1",
        tool: "propose_routine_update",
        status: "pending",
        readThirdPartyText: false,
        taintSources: [],
        skillsInContext: [],
        inferred: false,
        update: {
          ...INTENT,
          taskChanged: true,
          triggerChanged: false,
          webhookChange: null,
        },
      },
    ]);
  });

  it("批准后被拒：已被改过 / 不存在都是 rejected + 原因码；改成：saved", () => {
    for (const error of ["routine_changed", "routine_not_found", "interval_too_short"]) {
      expect(
        update(receipt("u1", "failed", { ok: false, error }, INTENT, "propose_routine_update")),
      ).toMatchObject({ status: "rejected", rejection: error });
    }
    expect(
      update(receipt("u1", "executed", { ok: true }, INTENT, "propose_routine_update"))?.status,
    ).toBe("saved");
  });

  it("任一侧缺 task / 触发器解不出来：不出卡；建审批失败（入参没有改前快照）也不出卡", () => {
    const bad = { ...INTENT, before: { task: "x", trigger: { type: "condition" } } };
    expect(cardsOf(message([awaiting("u1", bad, "call_u", "propose_routine_update")]))).toEqual([]);
    const noAfter = { ...INTENT, after: { trigger: SCHEDULE } };
    expect(cardsOf(message([awaiting("u1", noAfter, "call_u", "propose_routine_update")]))).toEqual(
      [],
    );
    expect(
      cardsOf(
        message([
          {
            type: "tool-propose_routine_update",
            toolCallId: "call_u",
            state: "output-error",
            input: { routineId: "rt-x", task: "y" },
            errorText: "invalid_input",
          },
        ]),
      ),
    ).toEqual([]);
  });

  it("回执卡：按存档意图出改前改后，带拒绝原因", () => {
    expect(
      routineReceiptCardsOf(
        message([], {
          approvalReceipts: [
            receipt(
              "u1",
              "failed",
              { ok: false, error: "routine_changed" },
              INTENT,
              "propose_routine_update",
            ),
          ],
        }),
      ),
    ).toEqual([
      {
        approvalId: "u1",
        tool: "propose_routine_update",
        status: "rejected",
        update: {
          ...INTENT,
          taskChanged: true,
          triggerChanged: false,
          webhookChange: null,
        },
        rejection: "routine_changed",
        webhookAddressRoutineId: null,
      },
    ]);
  });

  describe("改成 / 改离 webhook（ADR-0305 §10）", () => {
    const WEBHOOK = { type: "webhook", v: 1 };
    const TO_WEBHOOK = {
      ...INTENT,
      after: { task: INTENT.before.task, trigger: WEBHOOK },
      effects: { autoTradeCleared: true, unboundComputer: { nodeId: "n1", name: "MacBook Air" } },
    };
    const cardOf = (intent: unknown) =>
      cardsOf(message([awaiting("u1", intent, "call_u", "propose_routine_update")]))[0];

    it("改成 webhook：后果按快照（自动下单清掉、电脑解除）；没快照 = 什么都不清", () => {
      expect(cardOf(TO_WEBHOOK)).toMatchObject({
        update: {
          webhookChange: {
            kind: "to_webhook",
            autoTradeCleared: true,
            unboundComputer: { name: "MacBook Air" },
          },
        },
      });
      expect(
        cardOf({
          ...TO_WEBHOOK,
          effects: { autoTradeCleared: false, unboundComputer: { nodeId: "n1", name: null } },
        }),
      ).toMatchObject({
        update: {
          webhookChange: { autoTradeCleared: false, unboundComputer: { name: null } },
        },
      });
      const { effects: _effects, ...noSnapshot } = TO_WEBHOOK;
      expect(cardOf(noSnapshot)).toMatchObject({
        update: {
          webhookChange: { kind: "to_webhook", autoTradeCleared: false, unboundComputer: null },
        },
      });
    });

    it("改离 webhook：当前地址立即失效", () => {
      expect(
        cardOf({
          ...INTENT,
          before: { task: INTENT.before.task, trigger: WEBHOOK },
          after: { task: INTENT.before.task, trigger: SCHEDULE },
        }),
      ).toMatchObject({ update: { webhookChange: { kind: "from_webhook" } } });
    });

    it("回执：改成了 webhook → 带「去生成地址」的 Routine id；被拒 → null", () => {
      const cards = (status: string, result: unknown) =>
        routineReceiptCardsOf(
          message([], {
            approvalReceipts: [receipt("u1", status, result, TO_WEBHOOK, "propose_routine_update")],
          }),
        );
      expect(cards("executed", { ok: true, routineId: "rt-1" })[0]).toMatchObject({
        status: "saved",
        webhookAddressRoutineId: "rt-1",
      });
      expect(cards("failed", { ok: false, error: "routine_changed" })[0]).toMatchObject({
        webhookAddressRoutineId: null,
      });
    });
  });
});

describe("routineReceiptCardsOf：建 webhook Routine（ADR-0305 §10）", () => {
  const WEBHOOK_ROUTINE = {
    name: "TV alert",
    task: "Explain the alert",
    trigger: { type: "webhook", v: 1 },
    modelSlot: "chat",
  };
  const cards = (intent: unknown, status: string, result: unknown) =>
    routineReceiptCardsOf(
      message([], { approvalReceipts: [receipt("a1", status, result, intent, "propose_routine")] }),
    );

  it("批准建成：回执带新 Routine 的 id（深链去生成地址），结果里没有任何地址", () => {
    expect(
      cards(WEBHOOK_ROUTINE, "executed", { ok: true, routineId: "rt-9", name: "TV alert" })[0],
    ).toMatchObject({ tool: "propose_routine", status: "saved", webhookAddressRoutineId: "rt-9" });
  });

  it("非 webhook / 没建成 → null", () => {
    expect(
      cards({ ...WEBHOOK_ROUTINE, trigger: ROUTINE_INTENT.trigger }, "executed", {
        ok: true,
        routineId: "rt-9",
      })[0],
    ).toMatchObject({ webhookAddressRoutineId: null });
    expect(cards(WEBHOOK_ROUTINE, "denied", null)[0]).toMatchObject({
      webhookAddressRoutineId: null,
    });
  });
});
