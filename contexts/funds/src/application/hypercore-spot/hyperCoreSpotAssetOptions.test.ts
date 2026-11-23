import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { NetworkConfig } from "@sigla/shared-kernel";

import type { HyperCoreSpotToken } from "../../domain/hypercore-spot/hyperCoreSpotToken";
import {
  linkedCoreEvmTransferAssets,
  toCoreEvmTransferAssetOptions,
  toCoreTokenSendCoinOptions,
  type HyperCoreSpotOptionBalance,
} from "./hyperCoreSpotAssetOptions";

// 测试自持的 NetworkConfig（平台 runtime 由调用方注入）。
const network = new NetworkConfig(null);

interface TestBalance extends HyperCoreSpotOptionBalance {
  readonly token: number;
}

function metadata(
  coin: string,
  tokenIndex: number,
  overrides: Partial<HyperCoreSpotToken> = {},
): HyperCoreSpotToken {
  return {
    name: coin,
    displayName: coin,
    index: tokenIndex,
    tokenId: `0x${coin.toLowerCase()}`,
    weiDecimals: 5,
    evmContract: {
      address: "0x3333333333333333333333333333333333333333",
      extraWeiDecimals: 0,
    },
    isHyperEvmNative: false,
    ...overrides,
  };
}

function balance(coin: string, token: number, total: string, available = total): TestBalance {
  const totalBN = new BigNumber(total);
  const availableBN = new BigNumber(available);
  return {
    token,
    displayName: coin,
    total: totalBN,
    available: availableBN,
    hold: totalBN.minus(availableBN),
    spotHold: null,
  };
}

describe("toCoreTokenSendCoinOptions", () => {
  it("按 USDC 估值降序排列", () => {
    const options = toCoreTokenSendCoinOptions({
      balances: [balance("PURR", 1, "10"), balance("USDC", 0, "100")],
      tokenFor: (b) => metadata(b.displayName, b.token),
      markPxFor: (b) => (b.displayName === "USDC" ? "1" : "2"),
    });

    expect(options.map((o) => o.coin)).toEqual(["USDC", "PURR"]);
    expect(options[0]?.usdcValue?.toFixed()).toBe("100");
    expect(options[1]?.usdcValue?.toFixed()).toBe("20");
  });

  it("markPx 缺席的项估值为 null 并沉底，组内按币名排序", () => {
    const options = toCoreTokenSendCoinOptions({
      balances: [balance("HYPE", 2, "1"), balance("ACDD", 3, "1"), balance("USDC", 0, "5")],
      tokenFor: (b) => metadata(b.displayName, b.token),
      markPxFor: (b) => (b.displayName === "USDC" ? "1" : null),
    });

    expect(options.map((o) => o.coin)).toEqual(["USDC", "ACDD", "HYPE"]);
    expect(options[0]?.usdcValue?.toFixed()).toBe("5");
    expect(options[1]?.usdcValue).toBeNull();
    expect(options[2]?.usdcValue).toBeNull();
  });

  it("元数据非法的行被排除，不进候选集也不参与排序", () => {
    const options = toCoreTokenSendCoinOptions({
      balances: [balance("PURR", 1, "10"), balance("BAD", 99, "1")],
      tokenFor: (b) => (b.token === 99 ? null : metadata(b.displayName, b.token)),
      markPxFor: () => "1",
    });

    expect(options.map((o) => o.coin)).toEqual(["PURR"]);
  });
});

describe("linkedCoreEvmTransferAssets", () => {
  it("只保留已链接 HyperEVM 的资产", () => {
    const assets = linkedCoreEvmTransferAssets(
      {
        balances: [balance("PURR", 1, "10"), balance("BAD", 2, "1")],
        tokenFor: (b) =>
          b.token === 1 ? metadata("PURR", 1) : metadata("BAD", 2, { evmContract: null }),
      },
      network,
    );

    expect(assets.map((a) => a.tokenIndex)).toEqual([1]);
  });
});

describe("toCoreEvmTransferAssetOptions", () => {
  it("按币名字母序排列（不是估值）", () => {
    const options = toCoreEvmTransferAssetOptions(
      {
        balances: [balance("PURR", 1, "10"), balance("ACDD", 2, "5")],
        tokenFor: (b) => metadata(b.displayName, b.token),
        markPxFor: () => "2",
        evmBalanceFor: () => undefined,
      },
      network,
    );

    expect(options.map((o) => o.coin)).toEqual(["ACDD", "PURR"]);
  });

  it("Spot→EVM 估值用 spot total；EVM→Spot 估值用批量读的 EVM 侧余额；Core 可用额取 available", () => {
    const options = toCoreEvmTransferAssetOptions(
      {
        balances: [balance("PURR", 1, "10", "4")],
        tokenFor: () => metadata("PURR", 1),
        markPxFor: () => "2",
        evmBalanceFor: (tokenIndex) => (tokenIndex === 1 ? new BigNumber("3") : undefined),
      },
      network,
    );
    const option = options[0]!;

    expect(option.coreBalance.toFixed()).toBe("4");
    expect(option.spotUsdcValue?.toFixed()).toBe("20");
    expect(option.evmUsdcValue?.toFixed()).toBe("6");
  });

  it("EVM 侧批量读未到时 EVM→Spot 估值为 null", () => {
    const options = toCoreEvmTransferAssetOptions(
      {
        balances: [balance("PURR", 1, "10")],
        tokenFor: () => metadata("PURR", 1),
        markPxFor: () => "2",
        evmBalanceFor: () => undefined,
      },
      network,
    );
    const option = options[0]!;

    expect(option.spotUsdcValue?.toFixed()).toBe("20");
    expect(option.evmUsdcValue).toBeNull();
  });
});
