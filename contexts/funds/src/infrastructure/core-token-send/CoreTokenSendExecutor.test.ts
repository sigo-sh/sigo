import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { isAmbiguousUserSignedWrite } from "@sigla/shared-kernel";

import {
  createCoreTokenSendAsset,
  createCoreTokenSendPerpsAsset,
  type CoreTokenSendSpotAsset,
} from "../../domain/core-token-send/CoreTokenSendAsset";
import { executeCoreTokenSend, type CoreTokenSendExchange } from "./CoreTokenSendExecutor";

const SENDER = "0x1234567890abcdef1234567890abcdef12345678" as const;
const DESTINATION = "0x00000000000000000000000000000000000000ff" as const;
const PURR = createCoreTokenSendAsset({
  name: "PURR",
  tokenIndex: 1,
  tokenId: "0xc1fb593aeffbeb02f85e0308e9956a90",
  weiDecimals: 5,
  isHyperEvmNative: false,
}) as CoreTokenSendSpotAsset;

function fakeExchange(): CoreTokenSendExchange & {
  readonly sendAsset: ReturnType<typeof vi.fn>;
} {
  return { sendAsset: vi.fn().mockResolvedValue({ status: "ok" }) };
}

const run = (overrides: Partial<Parameters<typeof executeCoreTokenSend>[0]> = {}) => {
  const exchange = overrides.exchange ?? fakeExchange();
  return {
    exchange,
    promise: executeCoreTokenSend({
      exchange,
      asset: PURR,
      sender: SENDER,
      destination: DESTINATION,
      amount: "1.5",
      maximum: new BigNumber("10"),
      ...overrides,
    }),
  };
};

describe("executeCoreTokenSend", () => {
  it("Spot 腿 wire 逐字：sendAsset + 双 spot dex + <l1Name>:<tokenId> + 空 fromSubAccount", async () => {
    const exchange = fakeExchange();
    await executeCoreTokenSend({
      exchange,
      asset: PURR,
      sender: SENDER,
      destination: DESTINATION,
      amount: "1.5",
      maximum: new BigNumber("10"),
    });

    expect(exchange.sendAsset).toHaveBeenCalledWith({
      destination: DESTINATION,
      sourceDex: "spot",
      destinationDex: "spot",
      token: "PURR:0xc1fb593aeffbeb02f85e0308e9956a90",
      amount: "1.5",
      fromSubAccount: "",
    });
  });

  it("金额向下量化到 weiDecimals 后再上 wire", async () => {
    const exchange = fakeExchange();
    await executeCoreTokenSend({
      exchange,
      asset: PURR,
      sender: SENDER,
      destination: DESTINATION,
      amount: "1.23456789",
      maximum: new BigNumber("10"),
    });

    expect(exchange.sendAsset.mock.calls[0]?.[0]).toMatchObject({ amount: "1.23456" });
  });

  it("回传归一化后的金额与目的地", async () => {
    const { promise } = run({ destination: `  ${DESTINATION}  ` });
    await expect(promise).resolves.toEqual({ amount: "1.5", destination: DESTINATION });
  });

  it.each([
    ["格式非法", "0x123"],
    ["自转", SENDER],
    ["跨币 system address", "0x2000000000000000000000000000000000000002"],
  ])("目的地守卫不通过（%s）时不发出任何 wire", async (_label, destination) => {
    const exchange = fakeExchange();
    await expect(run({ exchange, destination }).promise).rejects.toThrow(RangeError);
    expect(exchange.sendAsset).not.toHaveBeenCalled();
  });

  it("Perps 腿 wire 逐字：sendAsset + 双空串 dex + token USDC + 空 fromSubAccount", async () => {
    const exchange = fakeExchange();
    await executeCoreTokenSend({
      exchange,
      asset: createCoreTokenSendPerpsAsset(),
      sender: SENDER,
      destination: DESTINATION,
      amount: "1.239",
      maximum: new BigNumber("543.21"),
    });

    expect(exchange.sendAsset).toHaveBeenCalledWith({
      destination: DESTINATION,
      sourceDex: "",
      destinationDex: "",
      token: "USDC",
      // Perps 腿 2 位精度：多出来的那一位向下截掉，不是四舍五入。
      amount: "1.23",
      fromSubAccount: "",
    });
  });

  it("金额超出可用额度时不发出任何 wire", async () => {
    const exchange = fakeExchange();
    await expect(run({ exchange, amount: "10.1" }).promise).rejects.toThrow(RangeError);
    expect(exchange.sendAsset).not.toHaveBeenCalled();
  });
});

describe("executeCoreTokenSend 落地口径", () => {
  it("超时 / 断线 = ambiguous，不能让用户一键再发成第二笔", async () => {
    const exchange = fakeExchange();
    exchange.sendAsset.mockRejectedValue(new TypeError("fetch failed"));
    const error = await run({ exchange }).promise.catch((e: unknown) => e);
    expect(isAmbiguousUserSignedWrite(error)).toBe(true);
  });

  it("钱包拒签 = preDispatch", async () => {
    const exchange = fakeExchange();
    exchange.sendAsset.mockRejectedValue(Object.assign(new Error("denied"), { code: 4001 }));
    await expect(run({ exchange }).promise).rejects.toMatchObject({ kind: "preDispatch" });
  });
});
