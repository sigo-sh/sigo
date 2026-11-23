import { ApiRequestError, HttpRequestError, ValidationError } from "@nktkas/hyperliquid";
import { signL1Action } from "@nktkas/hyperliquid/signing";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { NetworkConfig } from "../network/NetworkConfig";
import {
  classifyL1ActionFailure,
  createL1ActionDispatcher,
  L1ActionError,
  parseTwapOrderResponse,
} from "./l1ActionDispatcher";
import type { SigningWallet } from "./types";

vi.mock("@nktkas/hyperliquid/signing", () => ({
  signL1Action: vi.fn().mockResolvedValue({ r: "0x01", s: "0x02", v: 27 }),
}));

const wallet = {} as SigningWallet;
const network = {
  getCurrentNetwork: () => "testnet",
  getEndpoint: () => "https://api.hyperliquid-testnet.xyz",
} as NetworkConfig;
const SIGNATURE = { r: "0x01", s: "0x02", v: 27 };
const ACTION = {
  type: "twapOrder",
  twap: { a: 10_001, b: true, s: "1", r: false, m: 10_080, t: false },
};

describe("createL1ActionDispatcher", () => {
  beforeEach(() => {
    vi.mocked(signL1Action).mockClear();
  });

  it("每次 dispatch 取一次 nonce，签名后 POST /exchange 的 body 只含 action/signature/nonce", async () => {
    const request = vi.fn().mockResolvedValue({ status: "ok" });
    let nonce = 100;
    const dispatcher = createL1ActionDispatcher({
      network,
      wallet,
      nonceManager: () => nonce++,
      transport: { request },
    });

    await expect(dispatcher.dispatch(ACTION)).resolves.toEqual({ status: "ok" });
    await dispatcher.dispatch(ACTION);

    expect(signL1Action).toHaveBeenNthCalledWith(1, {
      wallet,
      action: ACTION,
      nonce: 100,
      isTestnet: true,
    });
    expect(request).toHaveBeenNthCalledWith(1, "exchange", {
      action: ACTION,
      signature: SIGNATURE,
      nonce: 100,
    });
    expect(request).toHaveBeenNthCalledWith(2, "exchange", {
      action: ACTION,
      signature: SIGNATURE,
      nonce: 101,
    });
    expect(Object.keys(request.mock.calls[0]?.[1] as object)).toEqual([
      "action",
      "signature",
      "nonce",
    ]);
  });

  it("deps.expiresAfter 作缺省：每次 dispatch 取值进签名与 body；返回 undefined 不带；显式传值优先", async () => {
    const request = vi.fn().mockResolvedValue({ status: "ok" });
    let expiresAfter: number | undefined = 16_000;
    const dispatcher = createL1ActionDispatcher({
      network,
      wallet,
      nonceManager: () => 1_000,
      expiresAfter: () => expiresAfter,
      transport: { request },
    });

    await dispatcher.dispatch(ACTION);
    expect(signL1Action).toHaveBeenLastCalledWith(
      expect.objectContaining({ nonce: 1_000, expiresAfter: 16_000 }),
    );
    expect(request).toHaveBeenLastCalledWith(
      "exchange",
      expect.objectContaining({ expiresAfter: 16_000 }),
    );

    await dispatcher.dispatch(ACTION, { expiresAfter: 9_999 });
    expect(request).toHaveBeenLastCalledWith(
      "exchange",
      expect.objectContaining({ expiresAfter: 9_999 }),
    );

    expiresAfter = undefined;
    await dispatcher.dispatch(ACTION);
    expect(request.mock.lastCall?.[1]).not.toHaveProperty("expiresAfter");
    expect(vi.mocked(signL1Action).mock.lastCall?.[0]).not.toHaveProperty("expiresAfter");
  });

  it("显式传 vaultAddress / expiresAfter 时同时进签名与 body", async () => {
    const request = vi.fn().mockResolvedValue({ status: "ok" });
    const dispatcher = createL1ActionDispatcher({
      network,
      wallet,
      nonceManager: () => 7,
      transport: { request },
    });
    const vaultAddress = "0x2222222222222222222222222222222222222222";

    await dispatcher.dispatch(ACTION, { vaultAddress, expiresAfter: 9_999 });

    expect(signL1Action).toHaveBeenCalledWith({
      wallet,
      action: ACTION,
      nonce: 7,
      isTestnet: true,
      vaultAddress,
      expiresAfter: 9_999,
    });
    expect(request).toHaveBeenCalledWith("exchange", {
      action: ACTION,
      signature: SIGNATURE,
      nonce: 7,
      vaultAddress,
      expiresAfter: 9_999,
    });
  });

  it("签名失败 → preDispatch，且请求从未发出", async () => {
    vi.mocked(signL1Action).mockRejectedValueOnce(new Error("User rejected"));
    const request = vi.fn();
    const dispatcher = createL1ActionDispatcher({
      network,
      wallet,
      nonceManager: () => 1,
      transport: { request },
    });

    await expect(dispatcher.dispatch(ACTION)).rejects.toMatchObject({
      kind: "preDispatch",
      message: "User rejected",
    });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("classifyL1ActionFailure", () => {
  it.each([
    ["L1ActionError 保留自身 kind", new L1ActionError("rejected", "x"), "rejected"],
    ["SDK 校验错误", new ValidationError("bad", { cause: undefined as never }), "preDispatch"],
    [
      "HTTP 429",
      new HttpRequestError({ response: new Response(null, { status: 429 }) }),
      "rejected",
    ],
    ["HL API 拒绝", new ApiRequestError({ status: "err", response: "nope" } as never), "rejected"],
    ["明确未发出", Object.assign(new Error("offline"), { requestSent: false }), "preDispatch"],
    [
      "HTTP 5xx",
      new HttpRequestError({ response: new Response(null, { status: 502 }) }),
      "ambiguous",
    ],
    ["传输中断", new Error("socket hang up"), "ambiguous"],
  ] as const)("%s", (_label, error, kind) => {
    expect(classifyL1ActionFailure(error)).toBe(kind);
  });
});

describe("parseTwapOrderResponse", () => {
  it("running ack → twapId", () => {
    expect(
      parseTwapOrderResponse({
        status: "ok",
        response: { type: "twapOrder", data: { status: { running: { twapId: 4242 } } } },
      }),
    ).toBe(4242);
  });

  it.each([
    [
      "data.status.error",
      { status: "ok", response: { data: { status: { error: "Insufficient spot balance" } } } },
      "Insufficient spot balance",
    ],
    ["顶层 err", { status: "err", response: "Invalid nonce" }, "Invalid nonce"],
  ])("%s → rejected 且保留 HL 原句", (_label, body, message) => {
    expect(() => parseTwapOrderResponse(body)).toThrow(
      expect.objectContaining({ kind: "rejected", message }),
    );
  });

  it.each([[null], [{ status: "ok", response: { data: {} } }], ["garbage"]])(
    "畸形响应 %j → ambiguous",
    (body) => {
      expect(() => parseTwapOrderResponse(body)).toThrow(
        expect.objectContaining({ kind: "ambiguous", message: "Malformed TWAP response" }),
      );
    },
  );
});
