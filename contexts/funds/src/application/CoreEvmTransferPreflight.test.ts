import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { CoreEvmTransferAsset } from "../domain/CoreEvmTransferAsset";
import { createCoreEvmTransferPreflight } from "./CoreEvmTransferPreflight";

const erc20Asset: CoreEvmTransferAsset = {
  name: "PURR",
  displayName: "PURR",
  tokenIndex: 1,
  tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
  hyperliquidToken: "PURR:0xc4bf3f870c0e9465323c0b6ed28096c2",
  systemAddress: "0x2000000000000000000000000000000000000001",
  kind: "erc20",
  evmContractAddress: "0x2222222222222222222222222222222222222222",
  coreDepositWalletAddress: null,
  coreWeiDecimals: 5,
  evmWeiDecimals: 18,
  extraWeiDecimals: 13,
  transferableDecimals: 5,
};

const nativeAsset = { ...erc20Asset, kind: "native" as const, evmContractAddress: null };

const balances = {
  coreToken: new BigNumber("5"),
  coreHype: new BigNumber("1"),
  evmToken: new BigNumber("2"),
  evmHype: new BigNumber("0.1"),
};

describe("createCoreEvmTransferPreflight", () => {
  it("按方向选择 token/HYPE 源，并用同一投影判定 quote 与 gas", () => {
    const preflight = createCoreEvmTransferPreflight(
      erc20Asset,
      "evmToCore",
      balances,
      new BigNumber("0.02"),
    );

    expect(preflight.sourceBalance?.toFixed()).toBe("2");
    expect(preflight.sourceHypeBalance?.toFixed()).toBe("0.1");
    expect(preflight.canQuoteGas("1")).toBe(true);
    expect(preflight.canQuoteGas("3")).toBe(false);
    expect(preflight.validate("1")).toEqual({
      amount: { valid: true, amount: new BigNumber("1") },
      gas: { valid: true },
    });
  });

  it("native MAX 扣 HYPE gas，ERC-20 MAX 不扣 token 本金", () => {
    const native = createCoreEvmTransferPreflight(
      nativeAsset,
      "evmToCore",
      balances,
      new BigNumber("0.02"),
    );
    const erc20 = createCoreEvmTransferPreflight(
      erc20Asset,
      "evmToCore",
      balances,
      new BigNumber("0.02"),
    );

    expect(native.maximum?.toFixed()).toBe("1.98");
    expect(erc20.maximum?.toFixed()).toBe("2");
  });

  it("缺 EVM 余额时不能 quote，金额或 gas 不满足时分别可辨", () => {
    const preflight = createCoreEvmTransferPreflight(
      erc20Asset,
      "evmToCore",
      { ...balances, evmToken: null, evmHype: new BigNumber("0") },
      new BigNumber("0.02"),
    );

    expect(preflight.canQuoteGas("0.1")).toBe(false);
    expect(preflight.validate("0.1").amount.valid).toBe(false);

    const insufficientGas = createCoreEvmTransferPreflight(
      nativeAsset,
      "evmToCore",
      { ...balances, evmHype: new BigNumber("0.01") },
      new BigNumber("0.02"),
    );
    expect(insufficientGas.validate("1").gas).toEqual({
      valid: false,
      missingHype: new BigNumber("1.01"),
    });
  });
});
