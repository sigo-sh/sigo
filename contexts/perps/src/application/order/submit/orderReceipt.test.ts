/**
 * 提交编排 → 回执的 status × 情况矩阵（ADR-0187 决策 3）。离线 / 写口未就绪 / 三类抛错 /
 * 回包四态 / chase 启动，每行断言 status + code + effect；writer 未被调用的两行同时断言不发请求。
 */
import { describe, expect, it, vi } from "vitest";

import { asAddress, L1ActionError } from "@sigla/shared-kernel";
import type { ChaseId, StartChaseInput } from "@sigla/trading-kernel";

import {
  PerpMarket,
  type PerpMarket as PerpMarketEntity,
} from "../../../domain/entities/PerpMarket";
import type { ChaseOrderVars, PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import { startChaseForReceipt, submitOrderForReceipt } from "./orderReceipt";
import { OrderWriteError, type OrderSubmissionOutcome } from "./OrderSubmitter";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const signedBy = asAddress("0x2222222222222222222222222222222222222222");
const vars: PlaceOrderVars = {
  kind: "market",
  market,
  side: "buy",
  size: "0.001",
  slippageBps: 800,
  mid: "84000",
};
const chaseVars: ChaseOrderVars = {
  kind: "chase",
  market,
  side: "buy",
  size: "0.001",
  boundaryPrice: null,
};
const online = () => true;
const offline = () => false;

function submission(submit: () => Promise<OrderSubmissionOutcome>, signer = signedBy) {
  return { submit: vi.fn(submit), signerAddress: vi.fn(async () => signer) };
}
const rejected = (reason: string): OrderSubmissionOutcome => ({
  status: "rejected",
  reason,
  attempts: [],
});

describe("submitOrderForReceipt — status × 情况", () => {
  it("离线 → notSent / submission.offline，writer 未被调用", async () => {
    const sub = submission(async () => rejected("never"));
    const receipt = await submitOrderForReceipt({ vars, isOnline: offline, submission: sub });
    expect(receipt).toMatchObject({ status: "notSent", code: "submission.offline" });
    expect(sub.submit).not.toHaveBeenCalled();
  });

  it("写口未就绪（signer 缺席）→ notSent / submission.notSent，不发请求", async () => {
    const receipt = await submitOrderForReceipt({ vars, isOnline: online, submission: undefined });
    expect(receipt).toMatchObject({ status: "notSent", code: "submission.notSent" });
  });

  it.each([
    [
      "preDispatch（签名 / 本地校验失败）",
      new OrderWriteError("preDispatch", "User rejected signing"),
      { status: "notSent", code: "submission.notSent", params: { error: "User rejected signing" } },
    ],
    [
      "rejected（HL 明确拒绝，含 builder 撤销）",
      new OrderWriteError("rejected", "order 0: Builder fee has not been approved."),
      { status: "rejected", code: "builder.unapproved", effect: { kind: "refreshAuthorization" } },
    ],
    [
      "kernel L1ActionError preDispatch",
      new L1ActionError("preDispatch", "L1 action signing failed"),
      { status: "notSent", code: "submission.notSent" },
    ],
    [
      "ambiguous（传输层失败）",
      new Error("Unknown HTTP request error: Failed to fetch"),
      { status: "unknown", tone: "warning", code: "submission.unknown" },
    ],
  ])("提交路径抛错：%s", async (_label, error, expected) => {
    const sub = submission(async () => {
      throw error;
    });
    const receipt = await submitOrderForReceipt({ vars, isOnline: online, submission: sub });
    expect(receipt).toMatchObject(expected);
  });

  it.each([
    [
      "拒单且缺失钱包 = 本次签名 agent → agent.invalid + invalidateAgent",
      rejected(`User or API Wallet ${signedBy} does not exist.`),
      {
        status: "rejected",
        code: "agent.invalid",
        effect: { kind: "invalidateAgent", agentAddress: signedBy },
      },
    ],
    [
      "拒单且缺失钱包是别的地址 → 普通拒单，不自愈",
      rejected("User or API Wallet 0x3333333333333333333333333333333333333333 does not exist."),
      { status: "rejected", code: "error" },
    ],
    [
      "普通拒单原文透传",
      rejected("Order must have minimum value of $10."),
      {
        status: "rejected",
        tone: "error",
        code: "error",
        params: { error: "Order must have minimum value of $10." },
      },
    ],
    [
      "回包 unknown → unknown",
      { status: "unknown", attempts: [] } satisfies OrderSubmissionOutcome,
      { status: "unknown", code: "submission.unknown" },
    ],
    [
      "回包受理（成交）→ accepted / open.filled",
      {
        status: "accepted",
        acceptance: "all",
        attempts: [
          {
            cloid: "0x00000000000000000000000000000001",
            role: "single",
            index: 0,
            status: "accepted",
            orderStatus: "filled",
            filledSize: "0.001",
            averagePrice: "84000",
          },
        ],
      } satisfies OrderSubmissionOutcome,
      { status: "accepted", tone: "success", code: "open.filled" },
    ],
  ] as const)("回包分类：%s", async (_label, outcome, expected) => {
    const sub = submission(async () => outcome);
    const receipt = await submitOrderForReceipt({ vars, isOnline: online, submission: sub });
    expect(receipt).toMatchObject(expected);
  });

  it("intent 显式传入 → 成交 code 按 intent（reverse）", async () => {
    const sub = submission(async () => ({
      status: "accepted",
      acceptance: "all",
      attempts: [
        {
          cloid: "0x00000000000000000000000000000001",
          role: "single",
          index: 0,
          status: "accepted",
          orderStatus: "filled",
          filledSize: "0.001",
          averagePrice: "84000",
        },
      ],
    }));
    const receipt = await submitOrderForReceipt({
      vars,
      intent: "reverse",
      isOnline: online,
      submission: sub,
    });
    expect(receipt.code).toBe("reverse.filled");
  });

  it("writer 级 preDispatch（签名 / 本地校验失败）经 OrderSubmitter 折成 requestSent:false → notSent", async () => {
    const sub = submission(async () => ({
      status: "rejected",
      reason: "User rejected signing",
      attempts: [],
      requestSent: false,
    }));
    const receipt = await submitOrderForReceipt({ vars, isOnline: online, submission: sub });
    expect(receipt).toMatchObject({
      status: "notSent",
      code: "submission.notSent",
      params: { error: "User rejected signing" },
    });
  });

  it("提交路径抛 rejected 时也带上签名者：本 agent 失效照样自愈", async () => {
    const sub = submission(async () => {
      throw new OrderWriteError("rejected", `User or API Wallet ${signedBy} does not exist.`);
    });
    const receipt = await submitOrderForReceipt({ vars, isOnline: online, submission: sub });
    expect(receipt).toMatchObject({
      status: "rejected",
      code: "agent.invalid",
      effect: { kind: "invalidateAgent", agentAddress: signedBy },
    });
  });

  it("writer 报不出签名者 → 仍按原文分类，不产出 agent 失效判定、不吞结果", async () => {
    const sub = {
      submit: vi.fn(async () => rejected(`User or API Wallet ${signedBy} does not exist.`)),
      signerAddress: vi.fn(async () => {
        throw new Error("no address");
      }),
    };
    const receipt = await submitOrderForReceipt({ vars, isOnline: online, submission: sub });
    expect(receipt).toMatchObject({ status: "rejected", code: "error" });
    expect(receipt.effect).toBeUndefined();
  });

  it("phase 回调透传给提交器", async () => {
    const sub = submission(async () => rejected("x"));
    const onPhase = vi.fn();
    await submitOrderForReceipt({ vars, isOnline: online, submission: sub, onPhase });
    expect(sub.submit).toHaveBeenCalledWith(vars, onPhase);
  });
});

describe("startChaseForReceipt — status × 情况", () => {
  it("离线 → notSent，runner 未被调用", async () => {
    const runner = {
      start: vi.fn(async (_input: StartChaseInput<PerpMarketEntity>) => "chase-1" as ChaseId),
    };
    const receipt = await startChaseForReceipt({ vars: chaseVars, isOnline: offline, runner });
    expect(receipt).toMatchObject({ status: "notSent", code: "submission.offline" });
    expect(runner.start).not.toHaveBeenCalled();
  });

  it("runner 缺席 → notSent / submission.notSent", async () => {
    const receipt = await startChaseForReceipt({ vars: chaseVars, isOnline: online, runner: null });
    expect(receipt).toMatchObject({ status: "notSent", code: "submission.notSent" });
  });

  it("启动成功 → accepted / chase.placed；boundaryPrice 以 BigNumber 交给 runner", async () => {
    const runner = {
      start: vi.fn(async (_input: StartChaseInput<PerpMarketEntity>) => "chase-1" as ChaseId),
    };
    const receipt = await startChaseForReceipt({
      vars: { ...chaseVars, boundaryPrice: "85000" },
      isOnline: online,
      runner,
    });
    expect(receipt).toMatchObject({ status: "accepted", code: "chase.placed" });
    expect(runner.start.mock.calls[0]?.[0].boundaryPrice?.toFixed()).toBe("85000");
  });

  it.each([
    [
      "HL 拒单且 builder 撤销 → builder.unapproved + refreshAuthorization",
      new L1ActionError("rejected", "Builder fee has not been approved."),
      { status: "rejected", code: "builder.unapproved", effect: { kind: "refreshAuthorization" } },
    ],
    [
      "HL 拒单且本次签名 agent 失效 → agent.invalid + invalidateAgent",
      new L1ActionError("rejected", `User or API Wallet ${signedBy} does not exist.`),
      {
        status: "rejected",
        code: "agent.invalid",
        effect: { kind: "invalidateAgent", agentAddress: signedBy },
      },
    ],
    [
      "HL 拒单 → rejected / error 原文",
      new L1ActionError("rejected", "Order must have minimum value of $10. asset=0"),
      {
        status: "rejected",
        code: "error",
        params: { error: "Order must have minimum value of $10. asset=0" },
      },
    ],
    [
      "确定没落地（协议保证已拒收 / 本地校验）→ notSent，可放心重试",
      new L1ActionError("preDispatch", "Chase order could not be placed. Please try again."),
      {
        status: "notSent",
        code: "submission.notSent",
        params: { error: "Chase order could not be placed. Please try again." },
      },
    ],
    [
      "结果不明（孤儿腿 / 被中断）→ unknown，永不引导重发",
      new L1ActionError(
        "ambiguous",
        "Chase order could not be confirmed. Check Open Orders for its final state.",
      ),
      { status: "unknown", code: "submission.unknown" },
    ],
    [
      "runner 之外的裸异常 → 按 ambiguous 归 unknown",
      new Error("socket closed"),
      { status: "unknown", code: "submission.unknown" },
    ],
  ] as const)("启动失败：%s", async (_label, error, expected) => {
    const runner = {
      start: vi.fn(async () => {
        throw error;
      }),
    };
    const receipt = await startChaseForReceipt({
      vars: chaseVars,
      isOnline: online,
      runner,
      signerAddress: async () => signedBy,
    });
    expect(receipt).toMatchObject(expected);
  });
});
