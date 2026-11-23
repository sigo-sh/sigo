import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  coreEvmTransferAvailabilityOf,
  findHyperCoreUsdcToken,
  hyperCoreUsdcAvailable,
  toCoreTokenSendAsset,
  type HyperCoreSpotToken,
} from "./hyperCoreSpotToken";

const USDC: HyperCoreSpotToken = {
  name: "USDC",
  displayName: "USDC",
  index: 0,
  tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
  weiDecimals: 8,
  evmContract: { address: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24", extraWeiDecimals: -2 },
  isHyperEvmNative: false,
};

const UNLINKED: HyperCoreSpotToken = {
  name: "PURR",
  displayName: "PURR",
  index: 1,
  tokenId: "0xc1fb593aeffbeb02f85e0308e9956a90",
  weiDecimals: 5,
  evmContract: null,
  isHyperEvmNative: false,
};

const CORE_DEPOSIT_WALLET = {
  walletAddress: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
  usdcAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
} as const;

describe("coreEvmTransferAvailabilityOf", () => {
  it("字段逐一映射到 Core↔EVM 资产；USDC 命中 CoreDepositWallet 走 coreDepositWallet kind", () => {
    const availability = coreEvmTransferAvailabilityOf(USDC, CORE_DEPOSIT_WALLET);
    expect(availability).toMatchObject({
      available: true,
      asset: {
        name: "USDC",
        tokenIndex: 0,
        tokenId: USDC.tokenId,
        coreWeiDecimals: 8,
        kind: "coreDepositWallet",
      },
    });
  });

  it("未链接 HyperEVM 的 token 不可划转", () => {
    expect(coreEvmTransferAvailabilityOf(UNLINKED, CORE_DEPOSIT_WALLET)).toEqual({
      available: false,
      reason: "unlinked",
    });
  });
});

describe("toCoreTokenSendAsset", () => {
  it("元数据缺失（null / undefined）⇒ null", () => {
    expect(toCoreTokenSendAsset(null)).toBeNull();
    expect(toCoreTokenSendAsset(undefined)).toBeNull();
  });

  it("Spot 腿 wire token 取 `<name>:<tokenId>`，精度取 weiDecimals，不要求链接 HyperEVM", () => {
    expect(toCoreTokenSendAsset(UNLINKED)).toMatchObject({
      hyperliquidToken: `PURR:${UNLINKED.tokenId}`,
      dex: "spot",
      decimals: 5,
      tokenIndex: 1,
    });
  });
});

describe("Spot Token Display Name（ADR-0167）", () => {
  // testnet 1204 TZERO → USDT：显示名只进渲染，签名载荷 token 字符串仍用 L1 名。
  const TZERO: HyperCoreSpotToken = {
    name: "TZERO",
    displayName: "USDT",
    index: 1204,
    tokenId: "0x" + "ab".repeat(16),
    weiDecimals: 8,
    evmContract: { address: "0x1111111111111111111111111111111111111111", extraWeiDecimals: 10 },
    isHyperEvmNative: false,
  };

  it("Send 资产发布显示名，hyperliquidToken 仍为 `<L1 名>:<tokenId>`", () => {
    const asset = toCoreTokenSendAsset(TZERO);
    expect(asset?.displayName).toBe("USDT");
    expect(asset?.hyperliquidToken).toBe(`TZERO:${TZERO.tokenId}`);
  });

  it("Core↔EVM 资产发布显示名，hyperliquidToken 仍为 L1 名", () => {
    const availability = coreEvmTransferAvailabilityOf(TZERO, {
      walletAddress: "0x2222222222222222222222222222222222222222",
      usdcAddress: "0x3333333333333333333333333333333333333333",
    });
    expect(availability.available && availability.asset.displayName).toBe("USDT");
    expect(availability.available && availability.asset.hyperliquidToken).toBe(
      `TZERO:${TZERO.tokenId}`,
    );
  });
});

describe("HyperCore USDC 定位", () => {
  it("按名字找 spotMeta 里的 USDC token；没有则 undefined", () => {
    expect(findHyperCoreUsdcToken([UNLINKED, USDC])).toBe(USDC);
    expect(findHyperCoreUsdcToken([UNLINKED])).toBeUndefined();
  });

  it("USDC 可动用额取余额行 available；从未持有按 0", () => {
    const rows = [
      { coin: "HYPE", available: new BigNumber("3") },
      { coin: "USDC", available: new BigNumber("12.5") },
    ];
    expect(hyperCoreUsdcAvailable(rows).toFixed()).toBe("12.5");
    expect(hyperCoreUsdcAvailable([]).toFixed()).toBe("0");
  });
});
