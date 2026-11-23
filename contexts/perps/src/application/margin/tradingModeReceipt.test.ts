/**
 * Trading Mode 回执分类器（ADR-0311）：status × 情况表驱动——改杠杆受理 / 切模式受理 / 受理后回读失败、
 * HL 拒、授权类 effect、signer 未就绪 / preDispatch ⇒ notSent、离线、ambiguous ⇒ unknown；另以
 * `submitTradingModeForReceipt` 跑通 `runTrackedWrite` 的抛错三分（真 SDK 错误类型）与受理后读侧收尾。
 */
import { ApiRequestError, HttpRequestError, ValidationError } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { WriteSettlement } from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import {
  classifyTradingModeReceipt,
  submitTradingModeForReceipt,
  tradingModeNotSentReceipt,
  type PerpsTradingModeReceipt,
  type TradingModeReceiptContext,
  type TradingModeSubmission,
} from "./tradingModeReceipt";
import { planTradingModeUpdate, type TradingModeUpdateCommand } from "./tradingModeUpdate";

const agent = asAddress("0x2222222222222222222222222222222222222222");
const BUILDER_REJECT = "Builder fee has not been approved.";
const AGENT_MISSING = `User or API Wallet ${agent} does not exist.`;

const leverageCtx: TradingModeReceiptContext = {
  coin: "ETH",
  command: { kind: "leverage", leverage: 10 },
  selection: { leverage: 10, marginMode: "cross" },
};
const marginModeCtx: TradingModeReceiptContext = {
  coin: "ETH",
  command: { kind: "marginMode", marginMode: "isolated" },
  selection: { leverage: 20, marginMode: "isolated" },
};
const leverageParams = { coin: "ETH", setting: "leverage", leverage: "10", marginMode: "cross" };
const marginModeParams = {
  coin: "ETH",
  setting: "marginMode",
  leverage: "20",
  marginMode: "isolated",
};

const failed = (
  failure: "preDispatch" | "rejected" | "ambiguous",
  message: string,
  signedBy: typeof agent | null = agent,
): WriteSettlement<void> => ({ kind: "failed", failure, message, signedBy });
const outcome = (): WriteSettlement<void> => ({
  kind: "outcome",
  outcome: undefined,
  signedBy: agent,
});

const FAILED_ERROR = { finality: "failed", tone: "error" } as const;

const CASES: ReadonlyArray<{
  readonly name: string;
  readonly context: TradingModeReceiptContext;
  readonly settlement: WriteSettlement<void>;
  readonly expected: PerpsTradingModeReceipt;
}> = [
  {
    name: "改杠杆受理 ⇒ accepted / tradingMode.leverageUpdated / filled",
    context: leverageCtx,
    settlement: outcome(),
    expected: {
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "tradingMode.leverageUpdated",
      params: leverageParams,
    },
  },
  {
    name: "切模式受理 ⇒ accepted / tradingMode.marginModeUpdated，带目标模式",
    context: marginModeCtx,
    settlement: outcome(),
    expected: {
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "tradingMode.marginModeUpdated",
      params: marginModeParams,
    },
  },
  {
    name: "HL 拒 ⇒ rejected / tradingMode.rejected，带原文",
    context: leverageCtx,
    settlement: failed("rejected", "Insufficient margin"),
    expected: {
      ...FAILED_ERROR,
      status: "rejected",
      code: "tradingMode.rejected",
      params: { ...leverageParams, error: "Insufficient margin" },
    },
  },
  {
    name: "builder fee 被撤 ⇒ rejected / builder.unapproved + refreshAuthorization",
    context: leverageCtx,
    settlement: failed("rejected", BUILDER_REJECT),
    expected: {
      ...FAILED_ERROR,
      status: "rejected",
      code: "builder.unapproved",
      params: { ...leverageParams, error: BUILDER_REJECT },
      effect: { kind: "refreshAuthorization" },
    },
  },
  {
    name: "本次签名 agent 失效 ⇒ rejected / agent.invalid + invalidateAgent",
    context: marginModeCtx,
    settlement: failed("rejected", AGENT_MISSING),
    expected: {
      ...FAILED_ERROR,
      status: "rejected",
      code: "agent.invalid",
      params: { ...marginModeParams, error: AGENT_MISSING },
      effect: { kind: "invalidateAgent", agentAddress: agent },
    },
  },
  {
    name: "签名者未知时 agent 原文不出 effect，落普通拒",
    context: marginModeCtx,
    settlement: failed("rejected", AGENT_MISSING, null),
    expected: {
      ...FAILED_ERROR,
      status: "rejected",
      code: "tradingMode.rejected",
      params: { ...marginModeParams, error: AGENT_MISSING },
    },
  },
  {
    name: "preDispatch（签名 / 本地校验失败）⇒ notSent / submission.notSent，带原因",
    context: leverageCtx,
    settlement: failed("preDispatch", "User rejected the request"),
    expected: {
      ...FAILED_ERROR,
      status: "notSent",
      code: "submission.notSent",
      params: { ...leverageParams, error: "User rejected the request" },
    },
  },
  {
    name: "离线 ⇒ notSent / submission.offline",
    context: leverageCtx,
    settlement: { kind: "offline" },
    expected: {
      ...FAILED_ERROR,
      status: "notSent",
      code: "submission.offline",
      params: leverageParams,
    },
  },
  {
    name: "写口未就绪 ⇒ notSent / submission.notSent",
    context: marginModeCtx,
    settlement: { kind: "unavailable" },
    expected: {
      ...FAILED_ERROR,
      status: "notSent",
      code: "submission.notSent",
      params: marginModeParams,
    },
  },
  {
    name: "结果不明 ⇒ unknown / tradingMode.unconfirmed（warning，不劝重发）",
    context: leverageCtx,
    settlement: failed("ambiguous", "fetch failed"),
    expected: {
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "tradingMode.unconfirmed",
      params: leverageParams,
    },
  },
];

describe("classifyTradingModeReceipt", () => {
  it.each(CASES)("$name", ({ context, settlement, expected }) => {
    expect(classifyTradingModeReceipt(settlement, context)).toEqual(expected);
  });
});

describe("tradingModeNotSentReceipt", () => {
  it("权威态未就绪（无补齐 selection）只带被编辑维度，不猜未编辑维度", () => {
    expect(
      tradingModeNotSentReceipt(
        "submission.notSent",
        { coin: "ETH", command: { kind: "marginMode", marginMode: "isolated" } },
        "Authoritative trading mode not ready",
      ).params,
    ).toEqual({
      coin: "ETH",
      setting: "marginMode",
      marginMode: "isolated",
      error: "Authoritative trading mode not ready",
    });
  });
});

describe("submitTradingModeForReceipt", () => {
  const command: TradingModeUpdateCommand = { kind: "leverage", leverage: 10 };
  const plan = planTradingModeUpdate({ leverage: 20, marginMode: "cross" }, command);

  function writer(
    update: TradingModeSubmission["updateLeverage"],
    afterAccepted: TradingModeSubmission["afterAccepted"] = async () => undefined,
  ): TradingModeSubmission {
    return {
      updateLeverage: vi.fn(update),
      afterAccepted: vi.fn(afterAccepted),
      signerAddress: async () => agent,
    };
  }

  function submit(submission: TradingModeSubmission | undefined, online = true) {
    return submitTradingModeForReceipt({
      coin: "ETH",
      command,
      plan,
      isOnline: () => online,
      submission,
    });
  }

  it("受理：补齐后的 request 交给写口，受理后用计划 selection 跑读侧收尾", async () => {
    const submission = writer(async () => undefined);
    const receipt = await submit(submission);
    expect(receipt).toMatchObject({ status: "accepted", code: "tradingMode.leverageUpdated" });
    expect(submission.updateLeverage).toHaveBeenCalledWith({ isCross: true, leverage: 10 });
    expect(submission.afterAccepted).toHaveBeenCalledWith({ leverage: 10, marginMode: "cross" });
  });

  it.each([
    { name: "异步 reject", after: () => Promise.reject(new Error("network down")) },
    {
      name: "同步抛",
      after: (): Promise<void> => {
        throw new Error("boom");
      },
    },
  ])("受理后读侧收尾失败（$name）⇒ 照常 accepted，只记日志", async ({ after }) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const receipt = await submit(writer(async () => undefined, after));
    expect(receipt).toMatchObject({ status: "accepted", code: "tradingMode.leverageUpdated" });
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());
  });

  it("回执不等后台回读：回读还没落地，受理回执已出", async () => {
    const submission = writer(
      async () => undefined,
      () => new Promise<void>(() => undefined),
    );
    const receipt = await submit(submission);
    expect(receipt).toMatchObject({ status: "accepted", code: "tradingMode.leverageUpdated" });
    expect(submission.afterAccepted).toHaveBeenCalledOnce();
  });

  it("离线不调写口", async () => {
    const submission = writer(async () => undefined);
    expect(await submit(submission, false)).toMatchObject({ code: "submission.offline" });
    expect(submission.updateLeverage).not.toHaveBeenCalled();
  });

  it("写口缺席（signer 未就绪）⇒ notSent，不再误归 rejected", async () => {
    expect(await submit(undefined)).toMatchObject({
      status: "notSent",
      code: "submission.notSent",
    });
  });

  it.each([
    {
      name: "HL status:err ⇒ rejected",
      error: new ApiRequestError(
        { status: "err", response: "Insufficient margin" },
        "Insufficient margin",
      ),
      status: "rejected",
      code: "tradingMode.rejected",
    },
    {
      name: "HTTP 429 ⇒ rejected（入口限流、未进撮合）",
      error: new HttpRequestError({
        response: new Response(null, { status: 429 }),
        detail: "null",
      }),
      status: "rejected",
      code: "tradingMode.rejected",
    },
    {
      name: "SDK 发送前 schema 失败 ⇒ notSent",
      error: new ValidationError("bad payload", { cause: undefined as never }),
      status: "notSent",
      code: "submission.notSent",
    },
    {
      name: "传输层失败 ⇒ unknown（可能已生效，不当拒绝）",
      error: new HttpRequestError({ detail: "Request timed out after 10000 ms" }),
      status: "unknown",
      code: "tradingMode.unconfirmed",
    },
  ])("$name", async ({ error, status, code }) => {
    const submission = writer(() => Promise.reject(error));
    expect(await submit(submission)).toMatchObject({ status, code });
    expect(submission.afterAccepted).not.toHaveBeenCalled();
  });
});
