/**
 * Close All 回执分类器（ADR-0311）：status × 情况表驱动，覆盖 §3 聚合优先级、整批级拒单、
 * 离线 / 写口未就绪 / 抛错三分，以及授权类 effect。
 */
import { describe, expect, it, vi } from "vitest";

import type { WriteSettlement } from "@sigla/account";
import { asAddress, type Cloid } from "@sigla/shared-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import {
  OrderWriteError,
  type AttemptOutcome,
  type OrderSubmissionOutcome,
} from "../submit/OrderSubmitter";
import {
  classifyCloseAllReceipt,
  submitCloseAllForReceipt,
  type CloseAllSubmission,
  type PerpsCloseAllReceipt,
} from "./closeAllReceipt";

const agent = asAddress("0x2222222222222222222222222222222222222222");
const BUILDER_REJECT = "Builder fee has not been approved.";
const AGENT_MISSING = `User or API Wallet ${agent} does not exist.`;

function leg(index: number, patch: Partial<AttemptOutcome>): AttemptOutcome {
  const cloid = `0x${String(index + 1).padStart(32, "0")}` as Cloid;
  return { cloid, role: "single", index, status: "accepted", ...patch };
}
const accepted = (index: number) => leg(index, { status: "accepted", orderStatus: "filled" });
const rejected = (index: number, reason = "Insufficient margin to place order.") =>
  leg(index, { status: "rejected", orderStatus: "rejected", reason });
const unknown = (index: number) => leg(index, { status: "unknown" });

const outcome = (
  raw: OrderSubmissionOutcome,
  signedBy: typeof agent | null = agent,
): WriteSettlement<OrderSubmissionOutcome> => ({ kind: "outcome", outcome: raw, signedBy });

type Expected = Pick<PerpsCloseAllReceipt, "status" | "finality" | "tone" | "code" | "params"> &
  Partial<Pick<PerpsCloseAllReceipt, "effect">>;

const counts = (submitted: number, failed: number, unknownCount: number, mode = "market") => ({
  submitted: String(submitted),
  failed: String(failed),
  unknown: String(unknownCount),
  mode,
});

const CASES: ReadonlyArray<{
  readonly name: string;
  readonly settlement: WriteSettlement<OrderSubmissionOutcome>;
  readonly expected: Expected;
}> = [
  {
    name: "全受理 ⇒ accepted / closeAll.placed / working",
    settlement: outcome({
      status: "accepted",
      acceptance: "all",
      attempts: [accepted(0), accepted(1)],
    }),
    expected: {
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "closeAll.placed",
      params: counts(2, 0, 0),
    },
  },
  {
    name: "部分（受理 + 拒）⇒ accepted / closeAll.partial，带首条被拒腿原文",
    settlement: outcome({
      status: "accepted",
      acceptance: "partial",
      attempts: [accepted(0), rejected(1, "first reject"), rejected(2, "second reject")],
    }),
    expected: {
      status: "accepted",
      finality: "working",
      tone: "warning",
      code: "closeAll.partial",
      params: { ...counts(1, 2, 0), error: "first reject" },
    },
  },
  {
    name: "全拒（逐腿）⇒ rejected / closeAll.rejected（mobile 不再误报 unavailable）",
    settlement: outcome({
      status: "rejected",
      attempts: [rejected(0, "leg 0 reject"), rejected(1)],
      reason: "leg 0 reject",
    }),
    expected: {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "closeAll.rejected",
      params: { ...counts(0, 2, 0), error: "leg 0 reject" },
    },
  },
  {
    name: "整批级拒单（原 throw 支）⇒ rejected，不抛，带原文",
    settlement: outcome({
      status: "rejected",
      attempts: [
        leg(0, { status: "rejected", orderStatus: "writeRejected", reason: "Too many requests" }),
        leg(1, { status: "rejected", orderStatus: "writeRejected", reason: "Too many requests" }),
      ],
      reason: "Too many requests",
    }),
    expected: {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "closeAll.rejected",
      params: { ...counts(0, 2, 0), error: "Too many requests" },
    },
  },
  {
    name: "整批签名 / 本地校验失败（requestSent:false）⇒ notSent / submission.notSent",
    settlement: outcome({
      status: "rejected",
      attempts: [
        leg(0, { status: "rejected", orderStatus: "preDispatchRejected", reason: "sign failed" }),
      ],
      reason: "sign failed",
      requestSent: false,
    }),
    expected: {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "submission.notSent",
      params: { error: "sign failed" },
    },
  },
  {
    name: "无腿发出（空批）⇒ notSent / closeAll.notReady",
    settlement: outcome({ status: "rejected", attempts: [], requestSent: false }),
    expected: {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "closeAll.notReady",
      params: { mode: "market" },
    },
  },
  {
    name: "含 unknown ⇒ unknown / closeAll.unconfirmed",
    settlement: outcome({ status: "unknown", attempts: [rejected(0), unknown(1)] }),
    expected: {
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "closeAll.unconfirmed",
      params: counts(0, 1, 1),
    },
  },
  {
    name: "受理 + unknown ⇒ 仍 unknown（受理的腿不掩盖不明的腿）",
    settlement: outcome({ status: "unknown", attempts: [accepted(0), unknown(1)] }),
    expected: {
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "closeAll.unconfirmed",
      params: counts(1, 0, 1),
    },
  },
  {
    name: "离线 ⇒ notSent / submission.offline",
    settlement: { kind: "offline" },
    expected: {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "submission.offline",
      params: {},
    },
  },
  {
    name: "写口未就绪 ⇒ notSent / submission.notSent",
    settlement: { kind: "unavailable" },
    expected: {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "submission.notSent",
      params: {},
    },
  },
  {
    name: "抛错 preDispatch ⇒ notSent / submission.notSent，带原因",
    settlement: { kind: "failed", failure: "preDispatch", message: "bad vars", signedBy: agent },
    expected: {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "submission.notSent",
      params: { error: "bad vars" },
    },
  },
  {
    name: "抛错 rejected ⇒ rejected / closeAll.rejected，带原文",
    settlement: { kind: "failed", failure: "rejected", message: "nope", signedBy: agent },
    expected: {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "closeAll.rejected",
      params: { error: "nope" },
    },
  },
  {
    name: "抛错 ambiguous ⇒ unknown / submission.unknown",
    settlement: {
      kind: "failed",
      failure: "ambiguous",
      message: "Failed to fetch",
      signedBy: agent,
    },
    expected: {
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "submission.unknown",
      params: {},
    },
  },
  {
    name: "builder 撤销（逐腿原文）⇒ builder.unapproved + refreshAuthorization",
    settlement: outcome({
      status: "rejected",
      attempts: [rejected(0, `order 0: ${BUILDER_REJECT}`), rejected(1, BUILDER_REJECT)],
      reason: BUILDER_REJECT,
    }),
    expected: {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "builder.unapproved",
      params: { ...counts(0, 2, 0), error: `order 0: ${BUILDER_REJECT}` },
      effect: { kind: "refreshAuthorization" },
    },
  },
  {
    name: "agent 失效（整批原文，签名者匹配）⇒ agent.invalid + invalidateAgent",
    settlement: outcome({
      status: "rejected",
      attempts: [
        leg(0, { status: "rejected", orderStatus: "writeRejected", reason: AGENT_MISSING }),
      ],
      reason: AGENT_MISSING,
    }),
    expected: {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "agent.invalid",
      params: { ...counts(0, 1, 0), error: AGENT_MISSING },
      effect: { kind: "invalidateAgent", agentAddress: agent },
    },
  },
  {
    name: "agent 失效（抛错路径）⇒ agent.invalid + invalidateAgent",
    settlement: { kind: "failed", failure: "rejected", message: AGENT_MISSING, signedBy: agent },
    expected: {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "agent.invalid",
      params: { error: AGENT_MISSING },
      effect: { kind: "invalidateAgent", agentAddress: agent },
    },
  },
];

describe("classifyCloseAllReceipt", () => {
  it.each(CASES)("$name", ({ settlement, expected }) => {
    expect(classifyCloseAllReceipt(settlement, "market")).toEqual(expected);
  });

  it("签名者未知时不产出 agent 失效 effect（宁可不自愈也不误删 key）", () => {
    const receipt = classifyCloseAllReceipt(
      outcome({ status: "rejected", attempts: [rejected(0, AGENT_MISSING)] }, null),
      "market",
    );
    expect(receipt).toMatchObject({ status: "rejected", code: "closeAll.rejected" });
    expect(receipt.effect).toBeUndefined();
  });

  it("部分受理里被拒腿是 builder 撤销原文 ⇒ 仍报 partial，但带 refreshAuthorization", () => {
    const receipt = classifyCloseAllReceipt(
      outcome({
        status: "accepted",
        acceptance: "partial",
        attempts: [accepted(0), rejected(1, BUILDER_REJECT)],
      }),
      "market",
    );
    expect(receipt).toMatchObject({
      status: "accepted",
      code: "closeAll.partial",
      effect: { kind: "refreshAuthorization" },
    });
  });

  it("Limit at Mid 模式在 params 里记 mid", () => {
    expect(
      classifyCloseAllReceipt(
        outcome({ status: "accepted", acceptance: "all", attempts: [accepted(0)] }),
        "limitAtMid",
      ).params["mode"],
    ).toBe("mid");
  });
});

describe("submitCloseAllForReceipt", () => {
  const btc = new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
  const items = [
    {
      position: new Position({
        coin: "BTC",
        signedSize: "1",
        entryPrice: "100",
        leverage: 10,
        marginMode: "cross",
      }),
      market: btc,
    },
  ];
  function submission(
    submitBatch: CloseAllSubmission["submitBatch"],
  ): CloseAllSubmission & { submitBatch: ReturnType<typeof vi.fn> } {
    return { submitBatch: vi.fn(submitBatch), signerAddress: async () => agent };
  }
  const base = {
    items,
    mode: "market" as const,
    isOnline: () => true,
    mids: () => ({ BTC: "50000" }),
    fetchDexMids: async () => ({}),
  };

  it("一次批量提交全部腿，按回包分类", async () => {
    const writer = submission(async () => ({
      status: "accepted",
      acceptance: "all",
      attempts: [accepted(0)],
    }));
    const receipt = await submitCloseAllForReceipt({ ...base, submission: writer });
    expect(writer.submitBatch).toHaveBeenCalledTimes(1);
    expect(writer.submitBatch.mock.calls[0]?.[0].entries).toHaveLength(1);
    expect(receipt.code).toBe("closeAll.placed");
  });

  it("离线不调写口", async () => {
    const writer = submission(async () => ({ status: "unknown", attempts: [] }));
    const receipt = await submitCloseAllForReceipt({
      ...base,
      isOnline: () => false,
      submission: writer,
    });
    expect(writer.submitBatch).not.toHaveBeenCalled();
    expect(receipt.code).toBe("submission.offline");
  });

  it("写口未就绪 ⇒ submission.notSent", async () => {
    const receipt = await submitCloseAllForReceipt({ ...base, submission: undefined });
    expect(receipt).toMatchObject({ status: "notSent", code: "submission.notSent" });
  });

  it("全部仓缺价被守卫跳过 ⇒ 不发请求，closeAll.notReady", async () => {
    const writer = submission(async () => ({ status: "unknown", attempts: [] }));
    const receipt = await submitCloseAllForReceipt({
      ...base,
      mids: () => ({}),
      submission: writer,
    });
    expect(writer.submitBatch).not.toHaveBeenCalled();
    expect(receipt.code).toBe("closeAll.notReady");
  });

  it("发单前段（取 mid / 组单）抛错 ⇒ 确定没发出，submission.notSent", async () => {
    const writer = submission(async () => ({ status: "unknown", attempts: [] }));
    const receipt = await submitCloseAllForReceipt({
      ...base,
      mids: () => {
        throw new Error("mids store unavailable");
      },
      submission: writer,
    });
    expect(writer.submitBatch).not.toHaveBeenCalled();
    expect(receipt).toMatchObject({
      status: "notSent",
      code: "submission.notSent",
      params: { error: "mids store unavailable" },
    });
  });

  it("HIP-3 补取 mid 失败只跳过该 DEX 的仓：全被跳过 ⇒ closeAll.notReady（notSent）", async () => {
    const hip3 = new PerpMarket({
      coin: "xyz:TSLA",
      assetIndex: 110000,
      szDecimals: 2,
      maxLeverage: 10,
      onlyIsolated: false,
      isDelisted: false,
      perpDex: "xyz",
    });
    const writer = submission(async () => ({ status: "unknown", attempts: [] }));
    const receipt = await submitCloseAllForReceipt({
      ...base,
      items: [{ position: items[0]!.position, market: hip3 }],
      fetchDexMids: async () => {
        throw new Error("info 503");
      },
      submission: writer,
    });
    expect(writer.submitBatch).not.toHaveBeenCalled();
    expect(receipt).toMatchObject({ status: "notSent", code: "closeAll.notReady" });
  });

  it("写口抛 OrderWriteError 按其自带三分归类，永不抛", async () => {
    const writer = submission(async () => {
      throw new OrderWriteError("ambiguous", "socket closed");
    });
    const receipt = await submitCloseAllForReceipt({ ...base, submission: writer });
    expect(receipt).toMatchObject({ status: "unknown", code: "submission.unknown" });
  });
});
