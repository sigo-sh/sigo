/**
 * `trailingStop` action 的 wire ACL（SIGLA-373）。
 *
 * 请求体与响应体逐字取自 `.scratch/hl-trailing-stop/FINDINGS.md`（SIGLA-540 testnet 实测）——
 * HL 官方文档至今未发布该 action，这里是唯一判官。
 */
import type { ExchangeClient } from "@nktkas/hyperliquid";
import { signL1Action } from "@nktkas/hyperliquid/signing";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createL1ActionDispatcher,
  type Address,
  type NetworkConfig,
  type SigningWallet,
} from "@sigla/shared-kernel";

import { OrderWriteError } from "../../application/order/submit/OrderSubmitter";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { PerpsOrderSubmissionWriter } from "./PerpsOrderSubmissionWriter";

vi.mock("@nktkas/hyperliquid/signing", () => ({
  signL1Action: vi.fn().mockResolvedValue({ r: "0x01", s: "0x02", v: 27 }),
}));

/** FINDINGS 用的就是 ETH，asset index 4。 */
const TESTNET = {
  getCurrentNetwork: () => "testnet",
  getEndpoint: () => "https://api.hyperliquid-testnet.xyz",
} as NetworkConfig;
const AGENT = "0x2222222222222222222222222222222222222222" as Address;

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 4,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const wallet = {} as SigningWallet;
const network = TESTNET;

type RawTransportRequest = <T>(endpoint: "exchange", payload: unknown) => Promise<T>;

function writerWith(request: ReturnType<typeof vi.fn>): PerpsOrderSubmissionWriter {
  return new PerpsOrderSubmissionWriter({
    client: {} as unknown as ExchangeClient,
    network,
    dispatchL1: createL1ActionDispatcher({
      network: TESTNET,
      wallet,
      nonceManager: () => 1_788_620_501_754,
      transport: { request: request as unknown as RawTransportRequest },
    }),
    agentAddress: AGENT,
  });
}

function okResponse(oid: number) {
  return { status: "ok", response: { type: "trailingStop", data: { oid } } };
}

describe("PerpsOrderSubmissionWriter — trailingStop", () => {
  beforeEach(() => {
    vi.mocked(signL1Action).mockClear();
  });

  it("变体 1：% 回撤、无 activation、Buy —— action 逐字对齐实测原文", async () => {
    const request = vi.fn().mockResolvedValue(okResponse(59_387_856_263));
    await expect(
      writerWith(request).write({
        action: "trailingStop",
        market,
        side: "buy",
        size: "0.0045",
        retracement: { kind: "percent", percent: "20" },
        activationPrice: null,
        reduceOnly: false,
      }),
    ).resolves.toEqual({ action: "trailingStop", oid: 59_387_856_263 });

    const action = {
      type: "trailingStop",
      asset: 4,
      isBuy: true,
      sz: "0.0045",
      reduceOnly: false,
      // 🔴 带 % 后缀、4 位小数；不是 0.2 也不是 "20"。
      retracement: { pct: "20.0000%" },
      activationPx: null,
    };
    expect(signL1Action).toHaveBeenCalledWith({
      wallet,
      action,
      nonce: 1_788_620_501_754,
      isTestnet: true,
    });
    expect(request).toHaveBeenCalledWith("exchange", {
      action,
      signature: { r: "0x01", s: "0x02", v: 27 },
      nonce: 1_788_620_501_754,
    });
  });

  // 🔴 testnet 现场回归（SIGLA-373）：L1 action hash 按 insertion order msgpack 编码，
  // 顺序写错服务端恢复出的是另一个地址，报 `User or API Wallet 0x… does not exist`——
  // 请求体看起来完全正确却恒被拒。键序真值取自官方 bundle 的构造器，不是 FINDINGS 里
  // 那份被探针排过序的 JSON。
  it("action 键序逐字对齐官方 bundle 构造器（顺序错=签名恢复出别的地址）", async () => {
    const request = vi.fn().mockResolvedValue(okResponse(1));
    await writerWith(request).write({
      action: "trailingStop",
      market,
      side: "buy",
      size: "0.0045",
      retracement: { kind: "percent", percent: "20" },
      activationPrice: null,
      reduceOnly: false,
    });
    const [, payload] = request.mock.calls[0] as [string, { action: Record<string, unknown> }];
    expect(Object.keys(payload.action)).toEqual([
      "type",
      "asset",
      "isBuy",
      "sz",
      "reduceOnly",
      "retracement",
      "activationPx",
    ]);
  });

  it("变体 2：USDC 绝对价差 + activationPx、Sell", async () => {
    const request = vi.fn().mockResolvedValue(okResponse(59_388_172_284));
    await writerWith(request).write({
      action: "trailingStop",
      market,
      side: "sell",
      size: "0.0045",
      retracement: { kind: "absolute", priceDelta: "300" },
      activationPrice: "2600",
      reduceOnly: false,
    });
    expect(request).toHaveBeenCalledWith(
      "exchange",
      expect.objectContaining({
        action: expect.objectContaining({
          isBuy: false,
          activationPx: "2600",
          retracement: { px: "300" },
        }),
      }),
    );
  });

  it("变体 3：持仓入口的 reduceOnly 走同一条 action，只差 reduceOnly 与方向", async () => {
    const request = vi.fn().mockResolvedValue(okResponse(59_388_299_645));
    await writerWith(request).write({
      action: "trailingStop",
      market,
      side: "buy",
      size: "0.1",
      retracement: { kind: "percent", percent: "20" },
      activationPrice: null,
      reduceOnly: true,
    });
    expect(request).toHaveBeenCalledWith(
      "exchange",
      expect.objectContaining({
        action: expect.objectContaining({ reduceOnly: true, sz: "0.1" }),
      }),
    );
  });

  it("协议无 builder 字段（同 twapOrder）—— 不注入 builder fee", async () => {
    const request = vi.fn().mockResolvedValue(okResponse(1));
    await writerWith(request).write({
      action: "trailingStop",
      market,
      side: "buy",
      size: "0.0045",
      retracement: { kind: "percent", percent: "5" },
      activationPrice: null,
      reduceOnly: false,
    });
    const [, payload] = request.mock.calls[0] as [string, { action: Record<string, unknown> }];
    expect(payload.action).not.toHaveProperty("builder");
    expect(payload.action).not.toHaveProperty("c");
  });

  it("HL 明确拒绝 → OrderWriteError(rejected)，原因原样透出", async () => {
    const request = vi.fn().mockResolvedValue({ status: "err", response: "Insufficient margin." });
    await expect(
      writerWith(request).write({
        action: "trailingStop",
        market,
        side: "buy",
        size: "0.0045",
        retracement: { kind: "percent", percent: "20" },
        activationPrice: null,
        reduceOnly: false,
      }),
    ).rejects.toMatchObject({ kind: "rejected", message: "Insufficient margin." });
  });

  // `status:"ok"` 信封内的拒绝形状 540 未实测，三种既有形状全认（认不出才 ambiguous）。
  it.each([
    ["data.error", { oid: undefined, error: "Insufficient margin." }],
    ["data.status.error（同 twapOrder）", { status: { error: "Insufficient margin." } }],
    ["data.statuses[].error（同 order）", { statuses: [{ error: "Insufficient margin." }] }],
  ])("ok 信封内的拒绝（%s）→ rejected，原因可读", async (_label, data) => {
    const request = vi
      .fn()
      .mockResolvedValue({ status: "ok", response: { type: "trailingStop", data } });
    await expect(
      writerWith(request).write({
        action: "trailingStop",
        market,
        side: "buy",
        size: "0.0045",
        retracement: { kind: "percent", percent: "20" },
        activationPrice: null,
        reduceOnly: false,
      }),
    ).rejects.toMatchObject({ kind: "rejected", message: "Insufficient margin." });
  });

  it("畸形响应 → OrderWriteError(ambiguous)，不当成受理", async () => {
    const request = vi.fn().mockResolvedValue({ status: "ok", response: { data: {} } });
    await expect(
      writerWith(request).write({
        action: "trailingStop",
        market,
        side: "buy",
        size: "0.0045",
        retracement: { kind: "percent", percent: "20" },
        activationPrice: null,
        reduceOnly: false,
      }),
    ).rejects.toBeInstanceOf(OrderWriteError);
  });
});
