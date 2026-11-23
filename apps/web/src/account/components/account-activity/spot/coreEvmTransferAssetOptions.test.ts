import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { toCoreEvmTransferAssetOptions } from "@sigla/funds/shell";
import type { SpotTokenMetadata } from "@sigla/spot";
import { SpotBalance } from "@sigla/spot/testing";

import { platformRuntime } from "@/boot/platformRuntime";

import { usdcValueForDirection } from "./coreEvmTransferAssetOptions";

// 候选集装配 / 排序 / 可用性归 funds（`hyperCoreSpotAssetOptions.test.ts`）；这里只验方向取值。
function metadata(coin: string, tokenIndex: number): SpotTokenMetadata {
  return {
    name: coin,
    displayName: coin,
    index: tokenIndex,
    tokenId: `0x${coin.toLowerCase()}`,
    szDecimals: 2,
    weiDecimals: 5,
    evmContract: {
      address: "0x3333333333333333333333333333333333333333",
      extraWeiDecimals: 0,
    },
    isHyperEvmNative: false,
  };
}

function balance(coin: string, token: number, total: string, available = total): SpotBalance {
  return new SpotBalance({
    coin,
    token,
    displayName: coin,
    total,
    hold: new BigNumber(total).minus(available).toFixed(),
    entryNtl: "0",
  });
}

describe("usdcValueForDirection", () => {
  it("Spot→EVM 估值用 spot total；EVM→Spot 估值用批量读的 EVM 侧余额", () => {
    const options = toCoreEvmTransferAssetOptions(
      {
        balances: [balance("PURR", 1, "10", "4")],
        tokenFor: () => metadata("PURR", 1),
        markPxFor: () => "2",
        evmBalanceFor: (tokenIndex) => (tokenIndex === 1 ? new BigNumber("3") : undefined),
      },
      platformRuntime.network,
    );
    const option = options[0]!;

    expect(usdcValueForDirection(option, "coreToEvm")?.toFixed()).toBe("20");
    expect(usdcValueForDirection(option, "evmToCore")?.toFixed()).toBe("6");
  });

  it("EVM 侧批量读未到时 EVM→Spot 估值为 null", () => {
    const options = toCoreEvmTransferAssetOptions(
      {
        balances: [balance("PURR", 1, "10")],
        tokenFor: () => metadata("PURR", 1),
        markPxFor: () => "2",
        evmBalanceFor: () => undefined,
      },
      platformRuntime.network,
    );
    const option = options[0]!;

    expect(usdcValueForDirection(option, "coreToEvm")?.toFixed()).toBe("20");
    expect(usdcValueForDirection(option, "evmToCore")).toBeNull();
  });
});
