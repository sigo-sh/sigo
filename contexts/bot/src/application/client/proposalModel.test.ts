import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import { profileProposalReasons, profileProposalsOf, profileReceiptCardsOf } from "./proposalModel";

function message(parts: unknown[], metadata?: unknown, id = "m-1"): UIMessage {
  return {
    id,
    role: "assistant",
    parts,
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

/** 单条消息自成线程（没有回执）。 */
const alone = (m: UIMessage) => approvalIndexOf([m]);
/** 单条消息，按它自己的线程出卡。 */
const cardsOf = (m: UIMessage) => profileProposalsOf(m, alone(m));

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

/** 线程：卡在 m-1，回执挂在 m-2 的 metadata 上。 */
function thread(...receipts: unknown[]): UIMessage[] {
  return [
    message([awaiting("a1", add("Mostly trades BTC"))]),
    message([{ type: "text", text: "later" }], { approvalReceipts: receipts }, "m-2"),
  ];
}

describe("profileProposalsOf", () => {
  it("待确认：没有回执 → pending；字段按意图快照（不是模型入参 / 复述）", () => {
    const messages = thread();
    expect(profileProposalsOf(messages[0]!, approvalIndexOf(messages))).toEqual([
      {
        toolCallId: "call_1",
        approvalId: "a1",
        tool: "save_profile_entry",
        body: "Mostly trades BTC",
        before: null,
        status: "pending",
        readThirdPartyText: false,
        taintSources: [],
        skillsInContext: [],
        inferred: false,
      },
    ]);
  });

  it("替换带旧条目正文；退役卡给那条的正文；理由码 model_inferred → 卡标 inferred", () => {
    const replace = {
      op: "replace",
      body: "Never above 3×",
      origin: "user_stated",
      before: { entryId: "e1", body: "Never above 5×", revision: 1 },
    };
    const retire = {
      op: "retire",
      origin: "inferred",
      entry: { entryId: "e2", body: "No memes", revision: 2 },
    };
    const inferred = awaiting("a3", retire, "call_3", "retire_profile_entry");
    const cards = cardsOf(
      message([
        awaiting("a2", replace, "call_2"),
        {
          ...inferred,
          output: { ...inferred.output, reasonCodes: ["persistent_change", "model_inferred"] },
        },
      ]),
    );
    expect(cards).toEqual([
      expect.objectContaining({
        tool: "save_profile_entry",
        body: "Never above 3×",
        before: "Never above 5×",
        inferred: false,
      }),
      expect.objectContaining({ tool: "retire_profile_entry", body: "No memes", inferred: true }),
    ]);
  });

  it("画像 tool 当场写完（saved / not_saved）：不出卡（出记忆行）", () => {
    const part = awaiting("a1", add("x"));
    expect(cardsOf(message([{ ...part, output: { ...part.output, status: "saved" } }]))).toEqual(
      [],
    );
  });

  it("理由码带 tainted_context（上下文读过第三方文本，SIGLA-1834）→ 卡标 readThirdPartyText", () => {
    const part = awaiting("a1", add("Mostly trades BTC"));
    const m = message([
      {
        ...part,
        output: { ...part.output, reasonCodes: ["persistent_change", "tainted_context"] },
      },
    ]);
    expect(cardsOf(m)[0]?.readThirdPartyText).toBe(true);
  });

  it.each([
    [receipt("a1", "executed", { ok: true, change: { kind: "added" } }), "saved"],
    [receipt("a1", "failed", { ok: false, error: "profile_full" }), "full"],
    [receipt("a1", "failed", { ok: false, error: "internal" }), "failed"],
    [receipt("a1", "denied"), "declined"],
    [receipt("a1", "expired"), "expired"],
  ])("回执 %o → %s", (r, status) => {
    const messages = thread(r);
    expect(profileProposalsOf(messages[0]!, approvalIndexOf(messages))[0]?.status).toBe(status);
  });

  it("同一张审批被重复提议（服务端复用）：整条线程只在第一次出卡（跨消息也一样）", () => {
    const m = message([
      awaiting("a1", add("x"), "call_1"),
      awaiting("a1", add("x"), "call_2"),
      awaiting("a2", add("y"), "call_3"),
    ]);
    expect(cardsOf(m).map((c) => c.toolCallId)).toEqual(["call_1", "call_3"]);
    // provider 的调用 id 跨轮重复（同为 call_1）也不算同一次调用
    const later = message([awaiting("a1", add("x"), "call_1")], undefined, "m-9");
    const index = approvalIndexOf([m, later]);
    expect(profileProposalsOf(later, index)).toEqual([]);
  });
});

describe("profileReceiptCardsOf", () => {
  it("挂在这条消息上的回执按结算先后出卡；坏形状 / 不认识的动作跳过", () => {
    const m = message([], {
      approvalReceipts: [
        receipt("a1", "executed", { ok: true }),
        receipt(
          "a5",
          "failed",
          { ok: false, error: "entry_changed" },
          {
            op: "retire",
            origin: "user_stated",
            entry: { entryId: "e", body: "No memes", revision: 1 },
          },
          "retire_profile_entry",
        ),
        // Routine 提案的回执归 routines 的读模型（SIG-234）：核心这里跳过
        receipt(
          "a2",
          "failed",
          { ok: false, error: "active_routine_limit" },
          {
            name: "n",
            task: "t",
            trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" },
            modelSlot: "chat",
          },
          "propose_routine",
        ),
        receipt("a3", "denied", null, { body: "x" }, "hl__place_order"),
        { approvalId: "a4", status: "nope" },
      ],
    });
    expect(profileReceiptCardsOf(m)).toEqual([
      {
        approvalId: "a1",
        tool: "save_profile_entry",
        status: "saved",
        body: "Mostly trades BTC",
        before: null,
      },
      {
        approvalId: "a5",
        tool: "retire_profile_entry",
        status: "rejected",
        body: "No memes",
      },
    ]);
    expect(profileReceiptCardsOf(message([]))).toEqual([]);
  });

  it("撤销那一刻重挂的回执（结果带 undoneAt）不出回执卡：结论在记忆行上（SIGLA-2023）", () => {
    const added = { kind: "added", entryId: "e1", revision: 1, body: "No memecoin ideas" };
    const m = message([], {
      approvalReceipts: [
        receipt(
          "a1",
          "executed",
          { ok: true, change: added, undoneAt: "2026-11-07T00:00:00.000Z", message: "done" },
          { op: "add", origin: "user_stated", body: "No memecoin ideas" },
        ),
        receipt(
          "a2",
          "executed",
          { ok: true, change: { ...added, entryId: "e2" }, undoneAt: null, message: "done" },
          { op: "add", origin: "user_stated", body: "No memecoin ideas" },
        ),
      ],
    });
    expect(profileReceiptCardsOf(m).map((card) => card.approvalId)).toEqual(["a2"]);
  });
});

describe("profileProposalReasons（SIGLA-2024，画像确认卡的原因）", () => {
  const card = { readThirdPartyText: false, taintSources: [], inferred: false };
  it("读过第三方文本：上下文级标记或本 Run 读过网页（域名可空）", () => {
    expect(profileProposalReasons(card, null)).toEqual({
      tainted: false,
      taintSources: [],
      domains: [],
      inferred: false,
    });
    expect(profileProposalReasons(card, ["blockworks.co"])).toEqual({
      tainted: true,
      taintSources: [],
      domains: ["blockworks.co"],
      inferred: false,
    });
    expect(
      profileProposalReasons({ readThirdPartyText: true, taintSources: [], inferred: true }, []),
    ).toEqual({
      tainted: true,
      taintSources: [],
      domains: [],
      inferred: true,
    });
    // 污染来源（ADR-0292 §1）：没有理由码 / 域名也算污染，来源原样给卡
    const web = { kind: "web" as const, ref: "coindesk.com" };
    expect(profileProposalReasons({ ...card, taintSources: [web] }, null)).toEqual({
      tainted: true,
      taintSources: [web],
      domains: [],
      inferred: false,
    });
  });
});
