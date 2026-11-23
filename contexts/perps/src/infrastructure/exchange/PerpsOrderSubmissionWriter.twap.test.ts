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

const TESTNET = {
  getCurrentNetwork: () => "testnet",
  getEndpoint: () => "https://api.hyperliquid-testnet.xyz",
} as NetworkConfig;
const AGENT = "0x2222222222222222222222222222222222222222" as Address;

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

describe("PerpsOrderSubmissionWriter TWAP", () => {
  beforeEach(() => {
    vi.mocked(signL1Action).mockClear();
  });

  it("自建 twapOrder action，经 signL1Action 签名后直接 POST /exchange", async () => {
    const twapOrder = vi.fn();
    const request = vi.fn().mockResolvedValue({
      status: "ok",
      response: { type: "twapOrder", data: { status: { running: { twapId: 17147 } } } },
    });
    const wallet = {} as SigningWallet;
    const network = TESTNET;
    const writer = new PerpsOrderSubmissionWriter({
      client: { twapOrder } as unknown as ExchangeClient,
      network,
      dispatchL1: createL1ActionDispatcher({
        network: TESTNET,
        wallet,
        nonceManager: () => 1_777_000_000_000,
        transport: { request },
      }),
      agentAddress: AGENT,
    });

    await expect(
      writer.write({
        action: "twap",
        market,
        side: "buy",
        size: "0.25",
        minutes: 10_080,
        randomize: true,
        reduceOnly: false,
      }),
    ).resolves.toEqual({ action: "twap", twapId: 17147 });

    const action = {
      type: "twapOrder",
      twap: { a: 1, b: true, s: "0.25", r: false, m: 10_080, t: true },
    };
    expect(signL1Action).toHaveBeenCalledWith({
      wallet,
      action,
      nonce: 1_777_000_000_000,
      isTestnet: true,
    });
    expect(request).toHaveBeenCalledWith("exchange", {
      action,
      signature: { r: "0x01", s: "0x02", v: 27 },
      nonce: 1_777_000_000_000,
    });
    expect(twapOrder).not.toHaveBeenCalled();
  });

  it.each([
    [
      "only trigger",
      { trigger: { price: "2000", above: true } },
      { t: { p: "2000", a: true }, s: null },
    ],
    ["only bound", { priceBound: "2100" }, { t: null, s: "2100" }],
    [
      "trigger and bound",
      { trigger: { price: "1900", above: false }, priceBound: "2100" },
      { t: { p: "1900", a: false }, s: "2100" },
    ],
  ] as const)("精确编码 %s details", async (_label, advanced, expectedDetails) => {
    const request = vi.fn().mockResolvedValue({
      status: "ok",
      response: { type: "twapOrder", data: { status: { running: { twapId: 17148 } } } },
    });
    const writer = new PerpsOrderSubmissionWriter({
      client: {} as ExchangeClient,
      network: TESTNET,
      dispatchL1: createL1ActionDispatcher({
        network: TESTNET,
        wallet: {} as SigningWallet,
        nonceManager: () => 1_777_000_000_003,
        transport: { request },
      }),
      agentAddress: AGENT,
    });

    await writer.write({
      action: "twap",
      market,
      side: "buy",
      size: "0.25",
      minutes: 30,
      randomize: true,
      reduceOnly: true,
      ...advanced,
    });

    const action = {
      type: "twapOrder",
      twap: { a: 1, b: true, s: "0.25", r: true, m: 30, t: true },
      details: expectedDetails,
    };
    expect(signL1Action).toHaveBeenLastCalledWith({
      wallet: expect.anything(),
      action,
      nonce: 1_777_000_000_003,
      isTestnet: true,
    });
    expect(request).toHaveBeenCalledWith("exchange", {
      action,
      signature: { r: "0x01", s: "0x02", v: 27 },
      nonce: 1_777_000_000_003,
    });
    expect(action).not.toHaveProperty("triggerPrice");
    expect(action).not.toHaveProperty("maxPrice");
    expect(action).not.toHaveProperty("minPrice");
  });

  it("把 HL body error 诚实映射为 rejected", async () => {
    const request = vi.fn().mockResolvedValue({
      status: "ok",
      response: { type: "twapOrder", data: { status: { error: "Invalid TWAP duration" } } },
    });
    const writer = new PerpsOrderSubmissionWriter({
      client: {} as ExchangeClient,
      network: TESTNET,
      dispatchL1: createL1ActionDispatcher({
        network: TESTNET,
        wallet: {} as SigningWallet,
        nonceManager: () => 1_777_000_000_001,
        transport: { request },
      }),
      agentAddress: AGENT,
    });

    const result = writer.write({
      action: "twap",
      market,
      side: "buy",
      size: "0.25",
      minutes: 10_081,
      randomize: false,
      reduceOnly: false,
    });

    await expect(result).rejects.toMatchObject({
      kind: "rejected",
      message: "Invalid TWAP duration",
    });
  });

  it("把 HL 顶层 err 诚实映射为 rejected", async () => {
    const request = vi.fn().mockResolvedValue({
      status: "err",
      response: "Failed to deserialize the JSON body",
    });
    const writer = new PerpsOrderSubmissionWriter({
      client: {} as ExchangeClient,
      network: TESTNET,
      dispatchL1: createL1ActionDispatcher({
        network: TESTNET,
        wallet: {} as SigningWallet,
        nonceManager: () => 1_777_000_000_002,
        transport: { request },
      }),
      agentAddress: AGENT,
    });

    const result = writer.write({
      action: "twap",
      market,
      side: "buy",
      size: "0.25",
      minutes: 10_080,
      randomize: false,
      reduceOnly: false,
    });

    await expect(result).rejects.toMatchObject({
      kind: "rejected",
      message: "Failed to deserialize the JSON body",
    });
  });
});
