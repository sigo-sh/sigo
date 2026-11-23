/**
 * 逐仓保证金回执分类器（ADR-0311）：status × 情况表驱动——加 / 减受理、HL 拒、授权类 effect、
 * signer 未就绪 / preDispatch ⇒ notSent、离线、ambiguous ⇒ unknown；另以 `submitMarginAdjustForReceipt`
 * 跑通 `runTrackedWrite` 的抛错三分（真 SDK 错误类型）。
 */
import { ApiRequestError, HttpRequestError, ValidationError } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { WriteSettlement } from "@sigla/account";
import { asAddress, L1ActionError } from "@sigla/shared-kernel";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import {
  classifyMarginAdjustReceipt,
  submitMarginAdjustForReceipt,
  type MarginAdjustCommand,
  type MarginAdjustSubmission,
  type PerpsMarginAdjustReceipt,
} from "./marginAdjustReceipt";

const agent = asAddress("0x2222222222222222222222222222222222222222");
const BUILDER_REJECT = "Builder fee has not been approved.";
const AGENT_MISSING = `User or API Wallet ${agent} does not exist.`;

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});
const add: MarginAdjustCommand = { market, deltaUsdc: "12.5", isLong: true };
const remove: MarginAdjustCommand = { market, deltaUsdc: "-7.25", isLong: false };
const addParams = { coin: "BTC", deltaUsdc: "12.5" };
const removeParams = { coin: "BTC", deltaUsdc: "7.25" };

const failed = (
  failure: "preDispatch" | "rejected" | "ambiguous",
  message: string,
  signedBy: typeof agent | null = agent,
): WriteSettlement<void> => ({ kind: "failed", failure, message, signedBy });

type Expected = Pick<PerpsMarginAdjustReceipt, "status" | "finality" | "tone" | "code" | "params"> &
  Partial<Pick<PerpsMarginAdjustReceipt, "effect">>;

const CASES: ReadonlyArray<{
  readonly name: string;
  readonly command: MarginAdjustCommand;
  readonly settlement: WriteSettlement<void>;
  readonly expected: Expected;
}> = [
  {
    name: "加保证金受理 ⇒ accepted / marginAdjust.added / filled",
    command: add,
    settlement: { kind: "outcome", outcome: undefined, signedBy: agent },
    expected: {
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "marginAdjust.added",
      params: addParams,
    },
  },
  {
    name: "减保证金受理 ⇒ accepted / marginAdjust.removed，deltaUsdc 取绝对值",
    command: remove,
    settlement: { kind: "outcome", outcome: undefined, signedBy: agent },
    expected: {
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "marginAdjust.removed",
      params: removeParams,
    },
  },
  {
    name: "HL 拒 ⇒ rejected / marginAdjust.rejected，带原文",
    command: remove,
    settlement: failed("rejected", "Insufficient margin"),
    expected: {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "marginAdjust.rejected",
      params: { ...removeParams, error: "Insufficient margin" },
    },
  },
  {
    name: "builder fee 被撤 ⇒ builder.unapproved + refreshAuthorization",
    command: add,
    settlement: failed("rejected", BUILDER_REJECT),
    expected: {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "builder.unapproved",
      params: { ...addParams, error: BUILDER_REJECT },
      effect: { kind: "refreshAuthorization" },
    },
  },
  {
    name: "本次签名 agent 失效 ⇒ agent.invalid + invalidateAgent",
    command: add,
    settlement: failed("rejected", AGENT_MISSING),
    expected: {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "agent.invalid",
      params: { ...addParams, error: AGENT_MISSING },
      effect: { kind: "invalidateAgent", agentAddress: agent },
    },
  },
  {
    name: "签名者未知时 agent 原文不出 effect，按普通拒单",
    command: add,
    settlement: failed("rejected", AGENT_MISSING, null),
    expected: {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "marginAdjust.rejected",
      params: { ...addParams, error: AGENT_MISSING },
    },
  },
  {
    name: "signer 未就绪（写口缺席）⇒ notSent / submission.notSent",
    command: add,
    settlement: { kind: "unavailable" },
    expected: {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "submission.notSent",
      params: addParams,
    },
  },
  {
    name: "preDispatch（签名 / 本地校验失败）⇒ notSent / submission.notSent，带原因",
    command: add,
    settlement: failed("preDispatch", "Invalid margin adjustment amount"),
    expected: {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "submission.notSent",
      params: { ...addParams, error: "Invalid margin adjustment amount" },
    },
  },
  {
    name: "离线 ⇒ notSent / submission.offline",
    command: add,
    settlement: { kind: "offline" },
    expected: {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "submission.offline",
      params: addParams,
    },
  },
  {
    name: "ambiguous（传输层失败）⇒ unknown / submission.unknown",
    command: remove,
    settlement: failed("ambiguous", "Request timed out"),
    expected: {
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "submission.unknown",
      params: removeParams,
    },
  },
];

describe("classifyMarginAdjustReceipt", () => {
  it.each(CASES)("$name", ({ command, settlement, expected }) => {
    const receipt = classifyMarginAdjustReceipt(settlement, command);
    expect(receipt).toEqual(expected);
  });
});

describe("submitMarginAdjustForReceipt", () => {
  function writer(update: MarginAdjustSubmission["updateIsolatedMargin"]): MarginAdjustSubmission {
    return { updateIsolatedMargin: vi.fn(update), signerAddress: async () => agent };
  }

  it("受理：原样把有符号 delta 交给写口", async () => {
    const submission = writer(async () => undefined);
    const receipt = await submitMarginAdjustForReceipt({
      command: remove,
      isOnline: () => true,
      submission,
    });
    expect(receipt.code).toBe("marginAdjust.removed");
    expect(submission.updateIsolatedMargin).toHaveBeenCalledWith(market, {
      deltaUsdc: "-7.25",
      isLong: false,
    });
  });

  it("离线不调写口", async () => {
    const submission = writer(async () => undefined);
    const receipt = await submitMarginAdjustForReceipt({
      command: add,
      isOnline: () => false,
      submission,
    });
    expect(receipt.code).toBe("submission.offline");
    expect(submission.updateIsolatedMargin).not.toHaveBeenCalled();
  });

  it("写口缺席（signer 未就绪）⇒ notSent，不再误归 rejected", async () => {
    const receipt = await submitMarginAdjustForReceipt({
      command: add,
      isOnline: () => true,
      submission: undefined,
    });
    expect(receipt).toMatchObject({ status: "notSent", code: "submission.notSent" });
  });

  it.each([
    {
      name: "HL status:err ⇒ rejected",
      error: new ApiRequestError(
        { status: "err", response: "Insufficient margin" },
        "Insufficient margin",
      ),
      status: "rejected",
      code: "marginAdjust.rejected",
    },
    {
      name: "HTTP 429 ⇒ rejected（入口限流、未进撮合）",
      error: new HttpRequestError({
        response: new Response(null, { status: 429 }),
        detail: "null",
      }),
      status: "rejected",
      code: "marginAdjust.rejected",
    },
    {
      name: "SDK 发送前 schema 失败 ⇒ notSent",
      error: new ValidationError("bad payload", { cause: undefined as never }),
      status: "notSent",
      code: "submission.notSent",
    },
    {
      name: "仓储本地金额校验失败 ⇒ notSent",
      error: new L1ActionError("preDispatch", "Invalid margin adjustment amount"),
      status: "notSent",
      code: "submission.notSent",
    },
    {
      name: "传输层超时 ⇒ unknown（可能已生效，不当拒绝）",
      error: new HttpRequestError({ detail: "Request timed out after 10000 ms" }),
      status: "unknown",
      code: "submission.unknown",
    },
  ])("$name", async ({ error, status, code }) => {
    const receipt = await submitMarginAdjustForReceipt({
      command: add,
      isOnline: () => true,
      submission: writer(() => Promise.reject(error)),
    });
    expect(receipt).toMatchObject({ status, code });
  });
});
