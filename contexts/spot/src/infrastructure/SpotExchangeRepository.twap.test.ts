/**
 * 现货 TWAP 写路径 wire ACL（SIGLA-904 / ADR-0154）：绕开 SDK `twapOrder` schema，
 * 经 kernel 共享直发出口 `signL1Action` → POST `/exchange`。
 */
import type { ExchangeClient } from "@nktkas/hyperliquid";
import { signL1Action } from "@nktkas/hyperliquid/signing";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createL1ActionDispatcher,
  type Address,
  type Cloid,
  type NetworkConfig,
  type SigningWallet,
} from "@sigla/shared-kernel";

import { SpotMarket } from "../domain/entities/SpotMarket";
import { SpotOrderSession } from "../domain/order/SpotOrderSession";
import { SpotExchangeRepository } from "./SpotExchangeRepository";

vi.mock("@nktkas/hyperliquid/signing", () => ({
  signL1Action: vi.fn().mockResolvedValue({ r: "0x01", s: "0x02", v: 27 }),
}));

const SIGNATURE = { r: "0x01", s: "0x02", v: 27 };
const wallet = {} as SigningWallet;

const market = new SpotMarket({
  name: "HYPE",
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenIdx: 0,
  assetIndex: 1,
  wsCoin: "@1",
  szDecimals: 2,
  tokenId: "0x01",
  isCanonical: true,
  isStrict: false,
});

function running(twapId: number) {
  return {
    status: "ok",
    response: { type: "twapOrder", data: { status: { running: { twapId } } } },
  };
}

function makeHarness(responses: ReadonlyArray<unknown>) {
  const request = vi.fn();
  for (const response of responses) {
    if (response instanceof Error) request.mockRejectedValueOnce(response);
    else request.mockResolvedValueOnce(response);
  }
  const twapOrder = vi.fn();
  const twapCancel = vi.fn().mockResolvedValue({});
  const client = { twapOrder, twapCancel } as unknown as ExchangeClient;
  const network = {
    getCurrentNetwork: () => "testnet",
    getEndpoint: () => "https://api.hyperliquid-testnet.xyz",
    getBuilderAddress: () => "0x1111111111111111111111111111111111111111",
    getBuilderFeeTenthsOfBp: () => 10,
  } as unknown as NetworkConfig;
  let nonce = 1_777_000_000_000;
  const rawActions = createL1ActionDispatcher({
    network,
    wallet,
    nonceManager: () => nonce++,
    transport: { request },
  });
  const session = new SpotOrderSession({
    cloidGen: { next: vi.fn(() => "0x00000000000000000000000000000001" as Cloid) },
  });
  const repo = new SpotExchangeRepository({
    client,
    session,
    network,
    rawActions,
    agentAddress: "0x2222222222222222222222222222222222222222" as Address,
  });
  return { repo, request, twapOrder, twapCancel };
}

describe("SpotExchangeRepository TWAP — 共享直发出口", () => {
  beforeEach(() => {
    vi.mocked(signL1Action).mockClear();
  });

  it("wire body = {type:twapOrder, twap:{a:10000+idx,b,s,r:false,m,t}}，无 builder / cloid，不经 SDK twapOrder", async () => {
    const { repo, request, twapOrder } = makeHarness([running(4242)]);

    const result = await repo.submitTwap(market, {
      side: "buy",
      size: "2.345",
      minutes: 30,
      randomize: true,
    });

    const action = {
      type: "twapOrder",
      twap: { a: 10_001, b: true, s: "2.34", r: false, m: 30, t: true },
    };
    expect(result).toEqual({ kind: "twap", status: "running", twapId: 4242 });
    expect(signL1Action).toHaveBeenCalledWith({
      wallet,
      action,
      nonce: 1_777_000_000_000,
      isTestnet: true,
    });
    expect(request).toHaveBeenCalledWith("exchange", {
      action,
      signature: SIGNATURE,
      nonce: 1_777_000_000_000,
    });
    // 键序即签名的一部分：顶层 type→twap，twap 内 a,b,s,r,m,t
    const sent = request.mock.calls[0]?.[1] as { action: { twap: object } };
    expect(Object.keys(sent.action)).toEqual(["type", "twap"]);
    expect(Object.keys(sent.action.twap)).toEqual(["a", "b", "s", "r", "m", "t"]);
    expect(JSON.stringify(sent)).not.toMatch(/"builder"|"c"|cloid/);
    expect(twapOrder).not.toHaveBeenCalled();
  });

  it("Advanced：trigger + priceBound 编码为顶层 details:{t:{p,a},s}，键序 type→twap→details", async () => {
    const { repo, request } = makeHarness([running(4244)]);

    const result = await repo.submitTwap(market, {
      side: "buy",
      size: "2",
      minutes: 30,
      randomize: false,
      trigger: { price: "127.5", above: true },
      priceBound: "139",
    });

    expect(result).toEqual({ kind: "twap", status: "running", twapId: 4244 });
    const sent = request.mock.calls[0]?.[1] as { action: Record<string, unknown> };
    expect(sent.action).toEqual({
      type: "twapOrder",
      twap: { a: 10_001, b: true, s: "2", r: false, m: 30, t: false },
      details: { t: { p: "127.5", a: true }, s: "139" },
    });
    expect(Object.keys(sent.action)).toEqual(["type", "twap", "details"]);
  });

  it("Advanced：只填 bound → details.t 为 null；都没填 → 不发 details", async () => {
    const { repo, request } = makeHarness([running(4245), running(4246)]);

    await repo.submitTwap(market, {
      side: "sell",
      size: "2",
      minutes: 30,
      randomize: false,
      priceBound: "90",
    });
    await repo.submitTwap(market, { side: "sell", size: "2", minutes: 30, randomize: false });

    const first = request.mock.calls[0]?.[1] as { action: { details?: unknown } };
    const second = request.mock.calls[1]?.[1] as { action: Record<string, unknown> };
    expect(first.action.details).toEqual({ t: null, s: "90" });
    expect(second.action).not.toHaveProperty("details");
  });

  it("m:10080（7d）照发不抛——SDK schema 的 1440 上限不再挡写路径", async () => {
    const { repo, request, twapOrder } = makeHarness([running(4243)]);

    const result = await repo.submitTwap(market, {
      side: "sell",
      size: "1",
      minutes: 10_080,
      randomize: false,
    });

    expect(result).toEqual({ kind: "twap", status: "running", twapId: 4243 });
    expect(request).toHaveBeenCalledWith(
      "exchange",
      expect.objectContaining({
        action: {
          type: "twapOrder",
          twap: { a: 10_001, b: false, s: "1", r: false, m: 10_080, t: false },
        },
      }),
    );
    expect(twapOrder).not.toHaveBeenCalled();
  });

  it("HL 明确拒绝时保留协议原因，不重发", async () => {
    const { repo, request } = makeHarness([
      { status: "ok", response: { data: { status: { error: "Insufficient spot balance" } } } },
    ]);

    const result = await repo.submitTwap(market, {
      side: "buy",
      size: "1",
      minutes: 5,
      randomize: false,
    });

    expect(result).toEqual({ kind: "twap", status: "error", error: "Insufficient spot balance" });
    expect(request).toHaveBeenCalledOnce();
  });

  it("签名失败 → error + requestSent:false，请求从未发出（ADR-0187 notSent）", async () => {
    vi.mocked(signL1Action).mockRejectedValueOnce(new Error("Agent key locked"));
    const { repo, request } = makeHarness([]);

    const result = await repo.submitTwap(market, {
      side: "buy",
      size: "1",
      minutes: 5,
      randomize: false,
    });

    expect(result).toEqual({
      kind: "twap",
      status: "error",
      error: "Agent key locked",
      requestSent: false,
    });
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ["传输中断", new Error("socket hang up")],
    ["畸形响应", { status: "ok", response: { data: {} } }],
  ])("%s → unknown（TWAP 无 cloid，绝不自动重发）", async (_label, response) => {
    const { repo, request } = makeHarness([response, running(1)]);

    const result = await repo.submitTwap(market, {
      side: "buy",
      size: "1",
      minutes: 5,
      randomize: false,
    });

    expect(result.status).toBe("unknown");
    expect(result.twapId).toBeUndefined();
    expect(request).toHaveBeenCalledOnce();
  });

  it("repo 不自行重放 nonce 冲突（重试归 signer 的 dispatchL1，ADR-0323 §4）：err body → error 原句", async () => {
    const { repo, request } = makeHarness([
      { status: "err", response: "Invalid nonce: duplicate nonce" },
    ]);

    const result = await repo.submitTwap(market, {
      side: "buy",
      size: "1",
      minutes: 5,
      randomize: false,
    });

    expect(result).toMatchObject({ kind: "twap", status: "error" });
    expect(request).toHaveBeenCalledOnce();
  });

  it("终止使用同一 spot asset identity + twapId", async () => {
    const { repo, twapCancel } = makeHarness([]);

    await repo.terminateTwap(market, 4242);

    expect(twapCancel).toHaveBeenCalledWith({ a: 10_001, t: 4242 });
  });
});
