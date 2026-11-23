import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import {
  createCoreTokenSendAsset,
  type CoreTokenSendSpotAsset,
} from "../../domain/core-token-send/CoreTokenSendAsset";
import { WithdrawWriteError } from "../../domain/withdraw/WithdrawError";
import { executeUnitWithdraw, type UnitWithdrawExchange } from "./UnitWithdrawExecutor";

const PROTOCOL_ADDRESS = "0x1c498a93b145e7a73d69691e9023f6f308e1cc3f" as const;

function makeUbtcAsset(): CoreTokenSendSpotAsset {
  const asset = createCoreTokenSendAsset({
    name: "UBTC",
    tokenIndex: 5,
    tokenId: "0x8f254b963e8468305d409b33aa137c67",
    weiDecimals: 8,
    isHyperEvmNative: false,
  });
  if (asset === null) throw new Error("test fixture asset is null");
  return asset;
}

function makeExchange() {
  const spotSend = vi.fn(async () => ({ status: "ok" }));
  const exchange: UnitWithdrawExchange = { spotSend };
  return { exchange, spotSend };
}

describe("executeUnitWithdraw", () => {
  it("发出 spotSend（不是 sendAsset），token 取 asset.hyperliquidToken，收款方为 protocol address", async () => {
    const { exchange, spotSend } = makeExchange();
    const asset = makeUbtcAsset();

    const result = await executeUnitWithdraw({
      exchange,
      asset,
      protocolAddress: PROTOCOL_ADDRESS,
      amount: "0.001",
      maximum: new BigNumber("0.05"),
      minimum: new BigNumber("0.00000001"),
    });

    expect(spotSend).toHaveBeenCalledWith({
      destination: PROTOCOL_ADDRESS,
      token: "UBTC:0x8f254b963e8468305d409b33aa137c67",
      amount: "0.001",
    });
    expect(result).toEqual({ amount: "0.001", destination: PROTOCOL_ADDRESS });
  });

  it("金额向下量化到 token 精度（8 位小数）", async () => {
    const { exchange, spotSend } = makeExchange();
    const asset = makeUbtcAsset();

    await executeUnitWithdraw({
      exchange,
      asset,
      protocolAddress: PROTOCOL_ADDRESS,
      amount: "0.0000000123456",
      maximum: new BigNumber("1"),
      minimum: new BigNumber("0.00000001"),
    });

    expect(spotSend).toHaveBeenCalledWith(expect.objectContaining({ amount: "0.00000001" }));
  });

  it("超出可用额度在任何 wire 调用之前拒绝——零 wire", async () => {
    const { exchange, spotSend } = makeExchange();
    const asset = makeUbtcAsset();

    await expect(
      executeUnitWithdraw({
        exchange,
        asset,
        protocolAddress: PROTOCOL_ADDRESS,
        amount: "10",
        maximum: new BigNumber("0.001"),
        minimum: new BigNumber("0.00000001"),
      }),
    ).rejects.toThrow(RangeError);
    expect(spotSend).not.toHaveBeenCalled();
  });

  it("非法金额（NaN / 空 / 非正）在任何 wire 调用之前拒绝——零 wire", async () => {
    const { exchange, spotSend } = makeExchange();
    const asset = makeUbtcAsset();

    for (const invalid of ["", "abc", "0", "-1"]) {
      await expect(
        executeUnitWithdraw({
          exchange,
          asset,
          protocolAddress: PROTOCOL_ADDRESS,
          amount: invalid,
          maximum: new BigNumber("1"),
          minimum: new BigNumber("0.00000001"),
        }),
      ).rejects.toThrow(RangeError);
    }
    expect(spotSend).not.toHaveBeenCalled();
  });

  it("HL 回结构化拒绝包时标 rejected（复用既有落地口径分类）", async () => {
    const { exchange, spotSend } = makeExchange();
    spotSend.mockRejectedValueOnce(
      Object.assign(new Error("Unit withdraw rejected"), { response: { status: "err" } }),
    );
    const asset = makeUbtcAsset();

    const failure = (await executeUnitWithdraw({
      exchange,
      asset,
      protocolAddress: PROTOCOL_ADDRESS,
      amount: "0.001",
      maximum: new BigNumber("1"),
      minimum: new BigNumber("0.00000001"),
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect(failure.kind).toBe("rejected");
  });

  it("传输层在途失败标 ambiguous——请求可能已经落到 HL", async () => {
    const { exchange, spotSend } = makeExchange();
    spotSend.mockRejectedValueOnce(new TypeError("Network request failed"));
    const asset = makeUbtcAsset();

    const failure = (await executeUnitWithdraw({
      exchange,
      asset,
      protocolAddress: PROTOCOL_ADDRESS,
      amount: "0.001",
      maximum: new BigNumber("1"),
      minimum: new BigNumber("0.00000001"),
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect(failure.kind).toBe("ambiguous");
  });
});

describe("executeUnitWithdraw 最小额复查（SIGLA-1398 包 B）", () => {
  it("低于 Unit 最小额 ⇒ preDispatch，spotSend 未被调用", async () => {
    const { exchange, spotSend } = makeExchange();
    await expect(
      executeUnitWithdraw({
        exchange,
        asset: makeUbtcAsset(),
        protocolAddress: PROTOCOL_ADDRESS,
        amount: "0.0001",
        maximum: new BigNumber("0.05"),
        minimum: new BigNumber("0.0003"),
      }),
    ).rejects.toMatchObject({ name: "WithdrawWriteError", kind: "preDispatch" });
    expect(spotSend).not.toHaveBeenCalled();
  });

  it("最小额读不到（null）⇒ fail closed，spotSend 未被调用", async () => {
    const { exchange, spotSend } = makeExchange();
    await expect(
      executeUnitWithdraw({
        exchange,
        asset: makeUbtcAsset(),
        protocolAddress: PROTOCOL_ADDRESS,
        amount: "0.001",
        maximum: new BigNumber("0.05"),
        minimum: null,
      }),
    ).rejects.toMatchObject({ kind: "preDispatch" });
    expect(spotSend).not.toHaveBeenCalled();
  });
});
