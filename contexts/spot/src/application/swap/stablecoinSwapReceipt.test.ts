/**
 * Stablecoin Swap / PM 还款回执分类器（ADR-0311）：status × 情况表驱动——全成 / 部分 / 滑点零成交 / 拒 /
 * resting ⇒ unknown / ambiguous / 离线 / 未就绪 / preDispatch / 授权类 effect；另以
 * `submitStablecoinSwapForReceipt` 跑通 `runTrackedWrite` 的抛错三分（真 SDK 错误类型）。
 */
import { ApiRequestError, HttpRequestError, ValidationError } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { WriteSettlement } from "@sigla/account";
import { asAddress, L1ActionError } from "@sigla/shared-kernel";

import type { StablecoinSwapOrderReceipt } from "../../domain/calculators/stablecoinSwap";
import { SpotMarket } from "../../domain/entities/SpotMarket";
import {
  classifyStablecoinSwapReceipt,
  submitStablecoinSwapForReceipt,
  type SpotStablecoinSwapReceipt,
  type StablecoinSwapCommand,
  type StablecoinSwapSubmission,
} from "./stablecoinSwapReceipt";

const agent = asAddress("0x2222222222222222222222222222222222222222");
const other = asAddress("0x3333333333333333333333333333333333333333");
const BUILDER_REJECT = "Builder fee has not been approved.";
const AGENT_MISSING = `User or API Wallet ${agent} does not exist.`;
const NO_MATCH = "Order could not immediately match against any resting orders. asset=11115";

const market = new SpotMarket({
  name: "TZERO",
  tokenIdx: 1204,
  quoteTokenIdx: 0,
  assetIndex: 1115,
  wsCoin: "@1115",
  szDecimals: 2,
  quote: "USDC",
  tokenId: "0x00",
  isCanonical: false,
  isStrict: false,
});

// 卖 12.17 TZERO 换 USDC（sell 侧：sold = 成交量、bought = 成交量 × 均价）。
const swap: StablecoinSwapCommand = {
  order: { market, side: "sell", price: "0.97515", size: "12.17" },
  labels: { sellLabel: "TZERO", buyLabel: "USDC" },
};
// PM 还款：买入债务 token（buy 侧：sold = 成交量 × 均价、bought = 成交量），另带债务与盘名。
const repay: StablecoinSwapCommand = {
  order: { market, side: "buy", price: "1.0099", size: "10" },
  labels: {
    sellLabel: "USDC",
    buyLabel: "TZERO",
    debtLabel: "TZERO",
    marketDisplayName: "TZERO/USDC",
  },
};
const labels = { sellLabel: "TZERO", buyLabel: "USDC" };

const outcome = (
  receipt: StablecoinSwapOrderReceipt,
  signedBy: typeof agent | null = agent,
): WriteSettlement<StablecoinSwapOrderReceipt> => ({ kind: "outcome", outcome: receipt, signedBy });

const failed = (
  failure: "preDispatch" | "rejected" | "ambiguous",
  message: string,
  signedBy: typeof agent | null = agent,
): WriteSettlement<StablecoinSwapOrderReceipt> => ({ kind: "failed", failure, message, signedBy });

type Expected = Pick<
  SpotStablecoinSwapReceipt,
  "status" | "finality" | "tone" | "code" | "params"
> &
  Partial<Pick<SpotStablecoinSwapReceipt, "effect">>;

const NOT_SENT = { status: "notSent", finality: "failed", tone: "error" } as const;
const REJECTED = { status: "rejected", finality: "failed", tone: "error" } as const;
const UNKNOWN = { status: "unknown", finality: "failed", tone: "warning" } as const;

const CASES: ReadonlyArray<{
  readonly name: string;
  readonly command?: StablecoinSwapCommand;
  readonly settlement: WriteSettlement<StablecoinSwapOrderReceipt>;
  readonly expected: Expected;
}> = [
  {
    name: "全成 ⇒ accepted / swap.filled / filled",
    settlement: outcome({ status: "filled", totalSz: "12.17", avgPx: "0.98" }),
    expected: {
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "swap.filled",
      params: { ...labels, sold: "12.17", bought: "11.9266", avgPx: "0.98" },
    },
  },
  {
    name: "部分成交 ⇒ accepted / swap.partial / filled（warning）",
    settlement: outcome({ status: "filled", totalSz: "5", avgPx: "0.98" }),
    expected: {
      status: "accepted",
      finality: "filled",
      tone: "warning",
      code: "swap.partial",
      params: {
        ...labels,
        sold: "5",
        bought: "4.9",
        avgPx: "0.98",
        filledSize: "5",
        requestedSize: "12.17",
      },
    },
  },
  {
    name: "PM 还款（buy 侧）全成：带债务与盘名，sold = 量 × 价",
    command: repay,
    settlement: outcome({ status: "filled", totalSz: "10", avgPx: "1.002" }),
    expected: {
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "swap.filled",
      params: { ...repay.labels, sold: "10.02", bought: "10", avgPx: "1.002" },
    },
  },
  {
    name: "滑点零成交（逐单 status）⇒ rejected / swap.slippage",
    settlement: outcome({ status: "error", error: NO_MATCH }),
    expected: { ...REJECTED, code: "swap.slippage", params: labels },
  },
  {
    name: "滑点零成交（整笔 action 抛出）⇒ 同一分类",
    settlement: failed("rejected", NO_MATCH),
    expected: { ...REJECTED, code: "swap.slippage", params: labels },
  },
  {
    name: "HL 拒（逐单 status）⇒ rejected / swap.rejected，带原文",
    settlement: outcome({ status: "error", error: "Insufficient spot balance asset=11115" }),
    expected: {
      ...REJECTED,
      code: "swap.rejected",
      params: { ...labels, error: "Insufficient spot balance asset=11115" },
    },
  },
  {
    name: "HL 拒（抛出，如 429）⇒ rejected / swap.rejected",
    settlement: failed("rejected", "429 Too Many Requests - null"),
    expected: {
      ...REJECTED,
      code: "swap.rejected",
      params: { ...labels, error: "429 Too Many Requests - null" },
    },
  },
  {
    name: "builder fee 被撤 ⇒ spot.builderUnapproved + refreshAuthorization",
    settlement: outcome({ status: "error", error: BUILDER_REJECT }),
    expected: {
      ...REJECTED,
      code: "spot.builderUnapproved",
      params: { ...labels, error: BUILDER_REJECT },
      effect: { kind: "refreshAuthorization" },
    },
  },
  {
    name: "本次签名 agent 失效（抛出）⇒ spot.agentInvalid + invalidateAgent",
    settlement: failed("rejected", AGENT_MISSING),
    expected: {
      ...REJECTED,
      code: "spot.agentInvalid",
      params: { ...labels, error: AGENT_MISSING },
      effect: { kind: "invalidateAgent", agentAddress: agent },
    },
  },
  {
    name: "失效的不是本次签名者 ⇒ 普通拒单，不出 effect",
    settlement: outcome({ status: "error", error: AGENT_MISSING }, other),
    expected: { ...REJECTED, code: "swap.rejected", params: { ...labels, error: AGENT_MISSING } },
  },
  {
    name: "签名者未知 ⇒ 不产出 agent 失效判定",
    settlement: failed("rejected", AGENT_MISSING, null),
    expected: { ...REJECTED, code: "swap.rejected", params: { ...labels, error: AGENT_MISSING } },
  },
  {
    name: "IOC 意外 resting ⇒ unknown / swap.unconfirmed",
    settlement: outcome({ status: "resting" }),
    expected: { ...UNKNOWN, code: "swap.unconfirmed", params: labels },
  },
  {
    name: "仓储回包 unknown（传输不明）⇒ unknown / swap.unconfirmed",
    settlement: outcome({ status: "unknown" }),
    expected: { ...UNKNOWN, code: "swap.unconfirmed", params: labels },
  },
  {
    name: "抛错 ambiguous ⇒ unknown / swap.unconfirmed",
    settlement: failed("ambiguous", "Request timed out"),
    expected: { ...UNKNOWN, code: "swap.unconfirmed", params: labels },
  },
  {
    name: "离线 ⇒ notSent / submission.offline",
    settlement: { kind: "offline" },
    expected: { ...NOT_SENT, code: "submission.offline", params: labels },
  },
  {
    name: "写口未就绪 ⇒ notSent / submission.notSent",
    settlement: { kind: "unavailable" },
    expected: { ...NOT_SENT, code: "submission.notSent", params: labels },
  },
  {
    name: "preDispatch（签名 / 本地校验失败）⇒ notSent，带原因",
    settlement: failed("preDispatch", "bad payload"),
    expected: {
      ...NOT_SENT,
      code: "submission.notSent",
      params: { ...labels, error: "bad payload" },
    },
  },
];

describe("classifyStablecoinSwapReceipt", () => {
  it.each(CASES)("$name", ({ command = swap, settlement, expected }) => {
    const receipt = classifyStablecoinSwapReceipt(settlement, command);
    expect(receipt).toEqual(expected);
  });
});

function writer(
  submitOrder: StablecoinSwapSubmission["submitOrder"],
): StablecoinSwapSubmission & { readonly submitOrder: ReturnType<typeof vi.fn> } {
  return {
    submitOrder: vi.fn(submitOrder),
    signerAddress: () => Promise.resolve(agent),
  };
}

describe("submitStablecoinSwapForReceipt", () => {
  it("以 FrontendMarket（IOC）提交命令里的盘 / 方向 / 价 / 量", async () => {
    const submission = writer(() =>
      Promise.resolve({
        cloid: "0x01" as never,
        status: "filled",
        totalSz: "12.17",
        avgPx: "0.98",
      }),
    );
    const receipt = await submitStablecoinSwapForReceipt({
      command: swap,
      isOnline: () => true,
      submission,
    });
    expect(submission.submitOrder).toHaveBeenCalledWith(market, {
      side: "sell",
      size: "12.17",
      price: "0.97515",
      tif: "FrontendMarket",
    });
    expect(receipt.code).toBe("swap.filled");
  });

  it("回包拒单原文对本次签名者判 agent 失效（签名者由写口报出）", async () => {
    const receipt = await submitStablecoinSwapForReceipt({
      command: swap,
      isOnline: () => true,
      submission: writer(() =>
        Promise.resolve({ cloid: "0x01" as never, status: "error", error: AGENT_MISSING }),
      ),
    });
    expect(receipt).toMatchObject({
      code: "spot.agentInvalid",
      effect: { kind: "invalidateAgent", agentAddress: agent },
    });
  });

  it("离线不调写口", async () => {
    const submission = writer(() => Promise.reject(new Error("unreachable")));
    const receipt = await submitStablecoinSwapForReceipt({
      command: swap,
      isOnline: () => false,
      submission,
    });
    expect(receipt.code).toBe("submission.offline");
    expect(submission.submitOrder).not.toHaveBeenCalled();
  });

  it("写口发单前本地规整失败（L1ActionError preDispatch）⇒ notSent，不锁成 unconfirmed", async () => {
    const receipt = await submitStablecoinSwapForReceipt({
      command: swap,
      isOnline: () => true,
      submission: writer(() =>
        Promise.reject(new L1ActionError("preDispatch", "Size rounds to zero lots")),
      ),
    });
    expect(receipt).toMatchObject({
      status: "notSent",
      code: "submission.notSent",
      params: { error: "Size rounds to zero lots" },
    });
  });

  it("写口缺席（signer 未就绪）⇒ notSent，不再误归 rejected", async () => {
    const receipt = await submitStablecoinSwapForReceipt({
      command: swap,
      isOnline: () => true,
      submission: undefined,
    });
    expect(receipt).toMatchObject({ status: "notSent", code: "submission.notSent" });
  });

  it.each([
    {
      name: "HL status:err ⇒ rejected",
      error: new ApiRequestError(
        { status: "err", response: "Insufficient spot balance" },
        "Insufficient spot balance",
      ),
      status: "rejected",
      code: "swap.rejected",
    },
    {
      name: "HTTP 429 ⇒ rejected（入口限流、未进撮合）",
      error: new HttpRequestError({
        response: new Response(null, { status: 429 }),
        detail: "null",
      }),
      status: "rejected",
      code: "swap.rejected",
    },
    {
      name: "SDK 发送前 schema 失败 ⇒ notSent",
      error: new ValidationError("bad payload", { cause: undefined as never }),
      status: "notSent",
      code: "submission.notSent",
    },
    {
      name: "L1ActionError preDispatch ⇒ notSent",
      error: new L1ActionError("preDispatch", "signing failed"),
      status: "notSent",
      code: "submission.notSent",
    },
    {
      name: "传输层超时 ⇒ unknown（可能已成交，不当拒绝）",
      error: new HttpRequestError({ detail: "Request timed out after 10000 ms" }),
      status: "unknown",
      code: "swap.unconfirmed",
    },
  ])("$name", async ({ error, status, code }) => {
    const receipt = await submitStablecoinSwapForReceipt({
      command: swap,
      isOnline: () => true,
      submission: writer(() => Promise.reject(error)),
    });
    expect(receipt).toMatchObject({ status, code });
  });
});
