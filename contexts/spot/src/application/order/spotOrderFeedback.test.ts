import { describe, expect, it } from "vitest";

import type { TradingWriteFinality } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";

import type {
  PlaceSpotOrderResult,
  PlaceSpotScaleResult,
  PlaceSpotTwapResult,
} from "../../infrastructure/SpotExchangeRepository";
import {
  classifySpotOrderReceipt,
  SPOT_BLOCKED_RECEIPT,
  type SpotOrderFeedbackCode,
  type SpotOrderReceipt,
  type SpotSubmissionResult,
} from "./spotOrderFeedback";

/**
 * spotOrderFeedback —— 现货下单「status × 情况」回执矩阵的唯一事实源（ADR-0032 / ADR-0187）。
 * 验证 status / tone / code / params / errors / effect，不验证文案（文案是 UI 的 Lingui 映射）。
 */
const CLOID = "0x1234" as PlaceSpotOrderResult["cloid"];
const AGENT = "0x00000000000000000000000000000000000000aa" as Address;
const ORDER = { side: "buy", coin: "HYPE" } as const;

function outcome(
  result: PlaceSpotOrderResult | PlaceSpotScaleResult | PlaceSpotTwapResult,
  signedBy: Address | null = null,
): SpotSubmissionResult {
  return { kind: "outcome", outcome: result, signedBy };
}

function scaleResult(
  outcomeKind: PlaceSpotScaleResult["outcome"],
  statuses: ReadonlyArray<"resting" | "filled" | "error" | "unknown">,
): PlaceSpotScaleResult {
  return {
    kind: "scale",
    outcome: outcomeKind,
    results: statuses.map((status, index) => ({
      index,
      cloid: `0x${String(index + 1).padStart(32, "0")}` as PlaceSpotOrderResult["cloid"],
      price: String(10 + index),
      size: "1",
      status,
      ...(status === "error" ? { error: `reject-${index}` } : {}),
    })),
  };
}

describe("classifySpotOrderReceipt —— status × 情况矩阵（ADR-0187 决策 3）", () => {
  it.each<[string, SpotSubmissionResult, string, string]>([
    ["离线", { kind: "offline" }, "notSent", "spot.offline"],
    ["写口未就绪", { kind: "unavailable" }, "notSent", "spot.notSent"],
    [
      "抛错 preDispatch",
      { kind: "failed", failure: "preDispatch", message: "sign failed" },
      "notSent",
      "spot.notSent",
    ],
    [
      "抛错 rejected",
      { kind: "failed", failure: "rejected", message: "Insufficient balance" },
      "rejected",
      "spot.error",
    ],
    [
      "抛错 ambiguous",
      { kind: "failed", failure: "ambiguous", message: "socket hang up" },
      "unknown",
      "spot.unknown",
    ],
    ["chase 已启动", { kind: "chaseStarted", chaseId: "c1" }, "accepted", "spot.chasePlaced"],
    ["限价挂出", outcome({ cloid: CLOID, status: "resting" }), "accepted", "spot.resting"],
    [
      "市价成交",
      outcome({ cloid: CLOID, status: "filled", totalSz: "1", avgPx: "2" }),
      "accepted",
      "spot.filled",
    ],
    ["单腿拒单", outcome({ cloid: CLOID, status: "error", error: "x" }), "rejected", "spot.error"],
    ["单腿不明", outcome({ cloid: CLOID, status: "unknown" }), "unknown", "spot.unknown"],
    ["Scale 全受理", outcome(scaleResult("accepted", ["resting"])), "accepted", "spot.scalePlaced"],
    [
      "Scale 部分受理",
      outcome(scaleResult("partial", ["resting", "error"])),
      "accepted",
      "spot.scalePartial",
    ],
    ["Scale 整批拒", outcome(scaleResult("rejected", ["error"])), "rejected", "spot.error"],
    [
      "Scale 整批未发出",
      outcome({ ...scaleResult("rejected", ["error"]), requestSent: false }),
      "notSent",
      "spot.notSent",
    ],
    ["Scale 不明", outcome(scaleResult("unknown", ["unknown"])), "unknown", "spot.scaleUnknown"],
    [
      "TWAP running",
      outcome({ kind: "twap", status: "running", twapId: 1 }),
      "accepted",
      "spot.twapStarted",
    ],
    ["TWAP 拒", outcome({ kind: "twap", status: "error", error: "x" }), "rejected", "spot.error"],
    [
      "TWAP 未发出",
      outcome({ kind: "twap", status: "error", error: "sign failed", requestSent: false }),
      "notSent",
      "spot.notSent",
    ],
    ["TWAP 不明", outcome({ kind: "twap", status: "unknown" }), "unknown", "spot.twapUnknown"],
  ])("%s → %s / %s", (_case, result, status, code) => {
    expect(classifySpotOrderReceipt(ORDER, result)).toMatchObject({ status, code });
  });

  it("notSent 带原因：errors 透传（壳可告诉用户为何没发出）", () => {
    expect(
      classifySpotOrderReceipt(ORDER, {
        kind: "failed",
        failure: "preDispatch",
        message: "sign failed",
      }),
    ).toEqual({
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "spot.notSent",
      params: {},
      errors: ["sign failed"],
    });
  });
});

describe("classifySpotOrderReceipt —— 授权类拒单经 account 识别（ADR-0187 决策 4）", () => {
  it("builder fee 被撤销 → refreshAuthorization", () => {
    expect(
      classifySpotOrderReceipt(
        ORDER,
        outcome({ cloid: CLOID, status: "error", error: "Builder fee has not been approved." }),
      ),
    ).toMatchObject({
      status: "rejected",
      code: "spot.builderUnapproved",
      effect: { kind: "refreshAuthorization" },
    });
  });

  it("本次签名的 agent 失效 → invalidateAgent（spot 首次获得自愈）", () => {
    expect(
      classifySpotOrderReceipt(ORDER, {
        kind: "failed",
        failure: "rejected",
        message: `User or API Wallet ${AGENT} does not exist.`,
        signedBy: AGENT,
      }),
    ).toMatchObject({
      status: "rejected",
      code: "spot.agentInvalid",
      effect: { kind: "invalidateAgent", agentAddress: AGENT },
    });
  });

  it("签名者未知时不产出 agent 失效判定", () => {
    const receipt = classifySpotOrderReceipt(ORDER, {
      kind: "failed",
      failure: "rejected",
      message: `User or API Wallet ${AGENT} does not exist.`,
    });
    expect(receipt.code).toBe("spot.error");
    expect(receipt.effect).toBeUndefined();
  });
});

describe("classifySpotOrderReceipt —— 单腿", () => {
  it("filled → params 带 side/coin/size/avgPx", () => {
    expect(
      classifySpotOrderReceipt(
        ORDER,
        outcome({ cloid: CLOID, status: "filled", totalSz: "0.5", avgPx: "69.35" }),
      ),
    ).toEqual({
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "spot.filled",
      params: { side: "buy", coin: "HYPE", size: "0.5", avgPx: "69.35" },
      errors: [],
    });
  });

  it("error 带消息 → errors 透传 HL 原文（清洗归壳层）", () => {
    const receipt = classifySpotOrderReceipt(
      ORDER,
      outcome({
        cloid: CLOID,
        status: "error",
        error: "Order could not immediately match against any resting orders. asset=10000",
      }),
    );
    expect(receipt.tone).toBe("error");
    expect(receipt.errors).toEqual([
      "Order could not immediately match against any resting orders. asset=10000",
    ]);
  });

  it("error 无消息 → errors 空（UI 再降级文案）", () => {
    expect(
      classifySpotOrderReceipt(ORDER, outcome({ cloid: CLOID, status: "error" })).errors,
    ).toEqual([]);
  });

  it("unknown 不误报为 resting", () => {
    expect(classifySpotOrderReceipt(ORDER, outcome({ cloid: CLOID, status: "unknown" }))).toEqual({
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "spot.unknown",
      params: { side: "buy", coin: "HYPE" },
      errors: [],
    });
  });
});

describe("classifySpotOrderReceipt —— Scale", () => {
  it("全部受理返回成功数量", () => {
    expect(
      classifySpotOrderReceipt(ORDER, outcome(scaleResult("accepted", ["resting", "resting"]))),
    ).toEqual({
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "spot.scalePlaced",
      params: { side: "buy", coin: "HYPE", accepted: "2", total: "2" },
      errors: [],
    });
  });

  it("部分受理但有腿已成交：终局报 filled（ADR-0204 决策 2）", () => {
    expect(
      classifySpotOrderReceipt(ORDER, outcome(scaleResult("partial", ["filled", "error"]))),
    ).toMatchObject({ code: "spot.scalePartial", finality: "filled" });
  });

  it("部分成功明确告警并保留全部原始拒绝原因", () => {
    expect(
      classifySpotOrderReceipt(
        { side: "sell", coin: "HYPE" },
        outcome(scaleResult("partial", ["resting", "error", "error"])),
      ),
    ).toEqual({
      status: "accepted",
      finality: "working",
      tone: "warning",
      code: "spot.scalePartial",
      params: { side: "sell", coin: "HYPE", accepted: "1", total: "3" },
      errors: ["reject-1", "reject-2"],
    });
  });

  it("整批拒绝不吞任一原始原因，逐条交壳层清洗（不预拼串）", () => {
    expect(
      classifySpotOrderReceipt(ORDER, outcome(scaleResult("rejected", ["error", "error"]))),
    ).toEqual({
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "spot.error",
      params: {},
      errors: ["reject-0", "reject-1"],
    });
  });

  it("首腿 filled 带完整成交明细 → spot.filled（SIGLA-1333：官方终态取 wire 顺序首腿）", () => {
    const result: PlaceSpotScaleResult = {
      kind: "scale",
      outcome: "accepted",
      results: [
        {
          index: 0,
          cloid: CLOID,
          price: "109.55",
          size: "0.1",
          status: "filled",
          totalSz: "0.1",
          avgPx: "109.18",
        },
        { index: 1, cloid: CLOID, price: "107.15", size: "0.1", status: "resting" },
      ],
    };
    expect(classifySpotOrderReceipt({ side: "buy", coin: "SOL" }, outcome(result))).toEqual({
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "spot.filled",
      params: { side: "buy", coin: "SOL", size: "0.1", avgPx: "109.18" },
      errors: [],
    });
  });

  it("首腿 resting（即使后面腿已 filled）→ 仍为 spot.scalePlaced", () => {
    const result: PlaceSpotScaleResult = {
      kind: "scale",
      outcome: "accepted",
      results: [
        { index: 0, cloid: CLOID, price: "109.55", size: "0.1", status: "resting" },
        {
          index: 1,
          cloid: CLOID,
          price: "107.15",
          size: "0.1",
          status: "filled",
          totalSz: "0.1",
          avgPx: "109.18",
        },
      ],
    };
    expect(classifySpotOrderReceipt(ORDER, outcome(result))).toMatchObject({
      code: "spot.scalePlaced",
      params: { accepted: "2", total: "2" },
    });
  });
});

describe("classifySpotOrderReceipt —— TWAP", () => {
  it("running 回 success + 权威 twapId", () => {
    expect(
      classifySpotOrderReceipt(
        { side: "buy", coin: "HYPE/USDC" },
        outcome({ kind: "twap", status: "running", twapId: 4242 }),
      ),
    ).toEqual({
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "spot.twapStarted",
      params: { side: "buy", coin: "HYPE/USDC", twapId: "4242" },
      errors: [],
    });
  });

  it("传输结果不明回 warning（引导去 TWAP 状态核实，不重发）", () => {
    expect(
      classifySpotOrderReceipt(
        { side: "buy", coin: "HYPE/USDC" },
        outcome({ kind: "twap", status: "unknown", error: "socket hang up" }),
      ),
    ).toEqual({
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "spot.twapUnknown",
      params: { side: "buy", coin: "HYPE/USDC" },
      errors: [],
    });
  });
});

describe("回执终局（finality）：全部 code 表驱动（ADR-0204 决策 2）", () => {
  const classify = (result: SpotSubmissionResult) => classifySpotOrderReceipt(ORDER, result);
  const rejectedWith = (error: string, signedBy: Address | null = null) =>
    classify(outcome({ cloid: CLOID, status: "error", error }, signedBy));

  /**
   * `Record` 穷尽 code 闭合集：新增 code 不补行即编译失败。每行 = [情况, 回执, 期望 finality]；
   * 同一 code 有多种成交事实（Scale 子腿汇总）时逐一列出。
   */
  const table: Record<
    SpotOrderFeedbackCode,
    ReadonlyArray<readonly [string, SpotOrderReceipt, TradingWriteFinality]>
  > = {
    "spot.filled": [
      [
        "市价成交",
        classify(outcome({ cloid: CLOID, status: "filled", totalSz: "1", avgPx: "2" })),
        "filled",
      ],
      [
        "Scale 首腿立即成交",
        classify(
          outcome({
            kind: "scale",
            outcome: "accepted",
            results: [
              {
                index: 0,
                cloid: CLOID,
                price: "10",
                size: "1",
                status: "filled",
                totalSz: "1",
                avgPx: "10",
              },
              { index: 1, cloid: CLOID, price: "11", size: "1", status: "resting" },
            ],
          }),
        ),
        "filled",
      ],
    ],
    "spot.resting": [
      ["限价挂出", classify(outcome({ cloid: CLOID, status: "resting" })), "working"],
    ],
    "spot.scalePlaced": [
      ["Scale 全挂", classify(outcome(scaleResult("accepted", ["resting", "resting"]))), "working"],
      [
        "Scale 首腿挂、后腿成交（无成交价不报 filled 文案，但终局按任一腿成交）",
        classify(outcome(scaleResult("accepted", ["resting", "filled"]))),
        "filled",
      ],
    ],
    "spot.scalePartial": [
      [
        "Scale 部分受理、受理腿都挂着",
        classify(outcome(scaleResult("partial", ["resting", "error"]))),
        "working",
      ],
      [
        "Scale 部分受理、有腿成交",
        classify(outcome(scaleResult("partial", ["filled", "error"]))),
        "filled",
      ],
    ],
    "spot.twapStarted": [
      [
        "TWAP running",
        classify(outcome({ kind: "twap", status: "running", twapId: 1 })),
        "working",
      ],
    ],
    "spot.chasePlaced": [
      ["Chase 已启动", classify({ kind: "chaseStarted", chaseId: "c1" }), "working"],
    ],
    "spot.unknown": [
      [
        "抛错 ambiguous",
        classify({ kind: "failed", failure: "ambiguous", message: "socket hang up" }),
        "failed",
      ],
      ["单腿不明", classify(outcome({ cloid: CLOID, status: "unknown" })), "failed"],
    ],
    "spot.scaleUnknown": [
      [
        "Scale 不明（含已挂腿）",
        classify(outcome(scaleResult("unknown", ["resting", "unknown"]))),
        "failed",
      ],
    ],
    "spot.twapUnknown": [
      ["TWAP 不明", classify(outcome({ kind: "twap", status: "unknown" })), "failed"],
    ],
    "spot.offline": [["离线", classify({ kind: "offline" }), "failed"]],
    "spot.notSent": [
      ["写口未就绪", classify({ kind: "unavailable" }), "failed"],
      [
        "TWAP 未发出",
        classify(
          outcome({ kind: "twap", status: "error", error: "sign failed", requestSent: false }),
        ),
        "failed",
      ],
    ],
    "spot.blocked": [["提交瞬间重裁决被挡", SPOT_BLOCKED_RECEIPT, "failed"]],
    "spot.agentInvalid": [
      ["agent 失效", rejectedWith(`User or API Wallet ${AGENT} does not exist.`, AGENT), "failed"],
    ],
    "spot.builderUnapproved": [
      ["builder fee 被撤销", rejectedWith("Builder fee has not been approved."), "failed"],
    ],
    "spot.error": [
      ["单腿拒单", rejectedWith("x"), "failed"],
      ["Scale 整批拒", classify(outcome(scaleResult("rejected", ["error"]))), "failed"],
      ["TWAP 拒", classify(outcome({ kind: "twap", status: "error", error: "x" })), "failed"],
    ],
  };

  it.each(
    Object.entries(table).flatMap(([code, rows]) =>
      rows.map(([label, receipt, finality]) => ({ code, label, receipt, finality })),
    ),
  )("$code · $label → $finality", ({ code, receipt, finality }) => {
    expect(receipt).toMatchObject({ code, finality });
  });
});
