import { describe, expect, it } from "vitest";

import type { TradingWriteFinality } from "@sigla/account";
import type { Address, Cloid } from "@sigla/shared-kernel";

import {
  classifyOutcomeCloseReceipt,
  classifyOutcomeOrderReceipt,
  OUTCOME_BLOCKED_RECEIPT,
  type OutcomeCloseFeedbackCode,
  type OutcomeCloseReceipt,
  type OutcomeCloseSubmission,
  type OutcomeOrderFeedbackCode,
  type OutcomeOrderReceipt,
  type OutcomeSubmissionResult,
} from "./outcomeOrderFeedback";

const cloid = "0x00000000000000000000000000000001" as Cloid;
const AGENT = "0x1111111111111111111111111111111111111111" as Address;
const OTHER = "0x2222222222222222222222222222222222222222" as Address;
const order = { side: "buy", outcomeSide: "yes" } as const;

const placed = (
  outcome: Extract<OutcomeSubmissionResult, { kind: "outcome" }>["outcome"],
): OutcomeSubmissionResult => ({ kind: "outcome", outcome, signedBy: AGENT });

describe("classifyOutcomeOrderReceipt — status × 情况矩阵（ADR-0187）", () => {
  it.each<[string, OutcomeSubmissionResult, Record<string, unknown>]>([
    ["离线 → notSent / offline", { kind: "offline" }, { status: "notSent", code: "offline" }],
    [
      "写口未就绪 → notSent / notSent",
      { kind: "unavailable" },
      { status: "notSent", code: "notSent", params: {} },
    ],
    [
      "preDispatch 抛错 → notSent 带原因",
      { kind: "failed", failure: "preDispatch", message: "bad tick", signedBy: null },
      { status: "notSent", code: "notSent", params: { error: "bad tick" } },
    ],
    [
      "HL 拒单抛错 → rejected / error 带原文",
      { kind: "failed", failure: "rejected", message: "Rate limited", signedBy: AGENT },
      {
        status: "rejected",
        finality: "failed",
        tone: "error",
        code: "error",
        params: { error: "Rate limited" },
      },
    ],
    [
      "传输态不明抛错 → unknown（只引导核实）",
      { kind: "failed", failure: "ambiguous", message: "Failed to fetch", signedBy: AGENT },
      { status: "unknown", finality: "failed", tone: "warning", code: "unknown", params: {} },
    ],
    [
      "回包成交 → accepted / filled 带量价",
      placed({ cloid, status: "filled", totalSz: "20", avgPx: "0.5" }),
      {
        status: "accepted",
        code: "filled",
        params: { side: "buy", outcomeSide: "yes", totalSz: "20", avgPx: "0.5" },
      },
    ],
    [
      "回包挂单 → accepted / resting",
      placed({ cloid, status: "resting", oid: 3 }),
      { status: "accepted", code: "resting", params: { side: "buy", outcomeSide: "yes" } },
    ],
    [
      "回包字符串受理 → accepted / accepted",
      placed({ cloid, status: "accepted" }),
      { status: "accepted", code: "accepted" },
    ],
    [
      "回包不明 → unknown",
      placed({ cloid, status: "unknown" }),
      { status: "unknown", code: "unknown" },
    ],
    [
      "回包拒单 → rejected / error",
      placed({ cloid, status: "error", error: "Order has invalid size." }),
      { status: "rejected", code: "error", params: { error: "Order has invalid size." } },
    ],
    [
      "builder fee 被撤销 → builderUnapproved + refreshAuthorization",
      placed({ cloid, status: "error", error: "Builder fee has not been approved." }),
      {
        status: "rejected",
        code: "builderUnapproved",
        effect: { kind: "refreshAuthorization" },
      },
    ],
    [
      "本次签名 agent 不存在 → agentInvalid + invalidateAgent",
      placed({
        cloid,
        status: "error",
        error: `User or API Wallet ${AGENT} does not exist.`,
      }),
      {
        status: "rejected",
        code: "agentInvalid",
        effect: { kind: "invalidateAgent", agentAddress: AGENT },
      },
    ],
    [
      "别人的 agent 不存在 → 普通拒单，不误删 key",
      placed({ cloid, status: "error", error: `User or API Wallet ${OTHER} does not exist.` }),
      { status: "rejected", code: "error" },
    ],
  ])("%s", (_name, submission, expected) => {
    expect(classifyOutcomeOrderReceipt(order, submission)).toMatchObject(expected);
  });

  it("重查无下单主语：受理一律只报 accepted", () => {
    expect(
      classifyOutcomeOrderReceipt({}, placed({ cloid, status: "filled", totalSz: "1" })),
    ).toEqual({
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "accepted",
      params: {},
    });
  });
});

describe("classifyOutcomeCloseReceipt — 逐笔分类后汇总", () => {
  const ok = placed({ cloid, status: "filled" });
  const rejectedLeg = placed({ cloid, status: "error", error: "Insufficient balance" });
  const unknownLeg = placed({ cloid, status: "unknown" });
  const notSentLeg: OutcomeSubmissionResult = {
    kind: "failed",
    failure: "preDispatch",
    message: "bad tick",
    signedBy: null,
  };
  const legs = (...items: Array<OutcomeSubmissionResult>): OutcomeCloseSubmission => ({
    kind: "legs",
    legs: items as Extract<OutcomeCloseSubmission, { kind: "legs" }>["legs"],
  });

  it.each<[string, "all" | "row" | "limit", OutcomeCloseSubmission, Record<string, unknown>]>([
    ["离线 → notSent / close.offline", "all", { kind: "offline" }, { code: "close.offline" }],
    [
      "写口未就绪 → notSent / close.notSent",
      "row",
      { kind: "unavailable" },
      { status: "notSent", code: "close.notSent", params: { entry: "row" } },
    ],
    [
      "全部受理 → closeAll.submitted 带笔数",
      "all",
      legs(ok, ok),
      {
        status: "accepted",
        finality: "filled",
        tone: "success",
        code: "closeAll.submitted",
        params: { entry: "all", submitted: "2", failed: "0" },
      },
    ],
    [
      "部分失败仍报受理，失败笔数随参数",
      "all",
      legs(ok, rejectedLeg, notSentLeg),
      { status: "accepted", params: { entry: "all", submitted: "1", failed: "2" } },
    ],
    [
      "任一笔不明 → unknown（压过受理，SIGLA-1517）",
      "all",
      legs(ok, unknownLeg),
      { status: "unknown", finality: "failed", tone: "warning", code: "close.unknown" },
    ],
    ["行内 Market 受理 → closeRow.closed", "row", legs(ok), { code: "closeRow.closed" }],
    ["行内 Limit 受理 → closeLimit.placed", "limit", legs(ok), { code: "closeLimit.placed" }],
    [
      "受理未成交（限价挂出）→ finality working",
      "limit",
      legs(placed({ cloid, status: "resting" })),
      { status: "accepted", finality: "working", code: "closeLimit.placed" },
    ],
    [
      "全部未发出 → notSent 带首条原因",
      "limit",
      legs(notSentLeg),
      { status: "notSent", code: "close.notSent", params: { entry: "limit", error: "bad tick" } },
    ],
    [
      "无一受理且有拒单 → rejected 带笔数与首条原文",
      "all",
      legs(notSentLeg, rejectedLeg),
      {
        status: "rejected",
        code: "close.rejected",
        params: { entry: "all", failed: "2", error: "bad tick" },
      },
    ],
    [
      "builder 撤销 → close.builderUnapproved + effect",
      "row",
      legs(placed({ cloid, status: "error", error: "Builder fee has not been approved." })),
      { code: "close.builderUnapproved", effect: { kind: "refreshAuthorization" } },
    ],
  ])("%s", (_name, entry, submission, expected) => {
    expect(classifyOutcomeCloseReceipt(entry, submission)).toMatchObject(expected);
  });
});

describe("回执终局（finality）：全部 code 表驱动（ADR-0204 决策 2）", () => {
  const classify = (submission: OutcomeSubmissionResult) =>
    classifyOutcomeOrderReceipt(order, submission);
  const rejectedWith = (error: string) => classify(placed({ cloid, status: "error", error }));
  const closeLegs = (
    entry: "all" | "row" | "limit",
    ...items: Array<Exclude<OutcomeSubmissionResult, { kind: "offline" }>>
  ) => classifyOutcomeCloseReceipt(entry, { kind: "legs", legs: items });
  const filledLeg = placed({ cloid, status: "filled" }) as Exclude<
    OutcomeSubmissionResult,
    { kind: "offline" }
  >;
  const restingLeg = placed({ cloid, status: "resting" }) as typeof filledLeg;
  const rejectedLeg = placed({ cloid, status: "error", error: "x" }) as typeof filledLeg;

  /**
   * `Record` 穷尽 code 闭合集：新增 code 不补行即编译失败。每行 = [情况, 回执, 期望 finality]；
   * 同一 code 有多种成交事实时逐一列出。
   */
  const orderTable: Record<
    OutcomeOrderFeedbackCode,
    ReadonlyArray<readonly [string, OutcomeOrderReceipt, TradingWriteFinality]>
  > = {
    filled: [["回包成交", classify(placed({ cloid, status: "filled", totalSz: "1" })), "filled"]],
    resting: [["回包挂单", classify(placed({ cloid, status: "resting", oid: 1 })), "working"]],
    accepted: [
      ["字符串受理", classify(placed({ cloid, status: "accepted" })), "working"],
      [
        "重查无主语、原单已成交",
        classifyOutcomeOrderReceipt({}, placed({ cloid, status: "filled" })),
        "filled",
      ],
      [
        "重查无主语、原单挂着",
        classifyOutcomeOrderReceipt({}, placed({ cloid, status: "resting" })),
        "working",
      ],
    ],
    unknown: [
      ["回包不明", classify(placed({ cloid, status: "unknown" })), "failed"],
      [
        "抛错 ambiguous",
        classify({ kind: "failed", failure: "ambiguous", message: "x", signedBy: null }),
        "failed",
      ],
    ],
    offline: [["离线", classify({ kind: "offline" }), "failed"]],
    notSent: [
      ["写口未就绪", classify({ kind: "unavailable" }), "failed"],
      [
        "preDispatch",
        classify({ kind: "failed", failure: "preDispatch", message: "x", signedBy: null }),
        "failed",
      ],
    ],
    blocked: [["提交瞬间重裁决被挡", OUTCOME_BLOCKED_RECEIPT, "failed"]],
    agentInvalid: [
      ["agent 失效", rejectedWith(`User or API Wallet ${AGENT} does not exist.`), "failed"],
    ],
    builderUnapproved: [
      ["builder fee 被撤销", rejectedWith("Builder fee has not been approved."), "failed"],
    ],
    error: [
      ["回包拒单", rejectedWith("Order has invalid size."), "failed"],
      [
        "抛错 rejected",
        classify({ kind: "failed", failure: "rejected", message: "x", signedBy: null }),
        "failed",
      ],
    ],
  };

  const closeTable: Record<
    OutcomeCloseFeedbackCode,
    ReadonlyArray<readonly [string, OutcomeCloseReceipt, TradingWriteFinality]>
  > = {
    "closeAll.submitted": [
      ["任一腿成交", closeLegs("all", restingLeg, filledLeg), "filled"],
      ["全部挂着", closeLegs("all", restingLeg, restingLeg), "working"],
      ["部分拒、受理腿成交", closeLegs("all", filledLeg, rejectedLeg), "filled"],
    ],
    "closeRow.closed": [["市价平仓成交", closeLegs("row", filledLeg), "filled"]],
    "closeLimit.placed": [
      ["限价挂出", closeLegs("limit", restingLeg), "working"],
      ["限价即时成交", closeLegs("limit", filledLeg), "filled"],
    ],
    "close.unknown": [
      [
        "任一腿不明（含已成交腿）",
        closeLegs("all", filledLeg, placed({ cloid, status: "unknown" }) as typeof filledLeg),
        "failed",
      ],
    ],
    "close.offline": [["离线", classifyOutcomeCloseReceipt("row", { kind: "offline" }), "failed"]],
    "close.notSent": [
      ["写口未就绪", classifyOutcomeCloseReceipt("all", { kind: "unavailable" }), "failed"],
      [
        "全部 preDispatch",
        closeLegs("limit", {
          kind: "failed",
          failure: "preDispatch",
          message: "x",
          signedBy: null,
        }),
        "failed",
      ],
    ],
    "close.agentInvalid": [
      [
        "agent 失效",
        closeLegs(
          "row",
          placed({
            cloid,
            status: "error",
            error: `User or API Wallet ${AGENT} does not exist.`,
          }) as typeof filledLeg,
        ),
        "failed",
      ],
    ],
    "close.builderUnapproved": [
      [
        "builder fee 被撤销",
        closeLegs(
          "row",
          placed({
            cloid,
            status: "error",
            error: "Builder fee has not been approved.",
          }) as typeof filledLeg,
        ),
        "failed",
      ],
    ],
    "close.rejected": [["全部拒单", closeLegs("all", rejectedLeg, rejectedLeg), "failed"]],
  };

  const rows = (table: Record<string, ReadonlyArray<readonly [string, unknown, string]>>) =>
    Object.entries(table).flatMap(([code, items]) =>
      items.map(([label, receipt, finality]) => ({ code, label, receipt, finality })),
    );

  it.each([...rows(orderTable), ...rows(closeTable)])(
    "$code · $label → $finality",
    ({ code, receipt, finality }) => {
      expect(receipt).toMatchObject({ code, finality });
    },
  );
});
