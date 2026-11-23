import { beforeEach, describe, expect, it, vi } from "vitest";

import { NetworkConfig, type MarketDataDemand } from "@sigla/shared-kernel";

import { hyperEvmUsdcAsset, hyperEvmUsdcAssetDemand } from "./hyperCoreSpotAssets";

const ACTIVE: MarketDataDemand = { display: true, data: true };
const INACTIVE: MarketDataDemand = { display: false, data: false };

const USDC_TOKEN = {
  name: "USDC",
  displayName: "USDC",
  index: 0,
  tokenId: "0xusdc",
  weiDecimals: 8,
  evmContract: { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", extraWeiDecimals: -2 },
  isHyperEvmNative: false,
} as const;

// 测试自持的 NetworkConfig（平台 runtime 由调用方注入，不再读模块级单例）。
let network: NetworkConfig;

beforeEach(() => {
  network = new NetworkConfig(null);
});

function resolve(demand: MarketDataDemand, tokens: readonly (typeof USDC_TOKEN)[] = [USDC_TOKEN]) {
  return hyperEvmUsdcAsset(tokens, hyperEvmUsdcAssetDemand(demand, network), network);
}

describe("hyperEvmUsdcAssetDemand", () => {
  it("kill switch 关着 ⇒ 不订（data/display 皆 false）", () => {
    vi.spyOn(network, "isCoreEvmTransferEnabled").mockReturnValue(false);
    expect(hyperEvmUsdcAssetDemand(ACTIVE, network)).toEqual({ display: false, data: false });
  });

  it("屏失焦只停展示时 display 跟随调用方（ADR-0130）", () => {
    network.switchNetwork("testnet");
    expect(hyperEvmUsdcAssetDemand({ display: false, data: true }, network)).toEqual({
      display: false,
      data: true,
    });
  });
});

describe("hyperEvmUsdcAsset", () => {
  it("demand.data=false 时不发布资产（即便 Spot 已经有 USDC token）", () => {
    network.switchNetwork("testnet");
    expect(resolve(INACTIVE)).toBeNull();
  });

  it("kill switch 关着时即便 Spot 有 USDC 也不发布", () => {
    network.switchNetwork("testnet");
    vi.spyOn(network, "isCoreEvmTransferEnabled").mockReturnValue(false);
    expect(resolve(ACTIVE)).toBeNull();
  });

  it("mainnet 已开闸——Spot 有 USDC 时同样发布 HyperEVM route 资产", () => {
    network.switchNetwork("mainnet");
    expect(resolve(ACTIVE)).toMatchObject({ name: "USDC", tokenIndex: 0 });
  });

  it("Spot 找不到 USDC token 时回 null（fail safe）", () => {
    network.switchNetwork("testnet");
    expect(resolve(ACTIVE, [{ ...USDC_TOKEN, name: "HYPE" } as never])).toBeNull();
  });

  it("testnet + demand 全开且 Spot 有 USDC 元数据时构造出 CoreEvmTransferAsset", () => {
    network.switchNetwork("testnet");
    expect(resolve(ACTIVE)).toMatchObject({
      name: "USDC",
      tokenIndex: 0,
      kind: "erc20",
      evmContractAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
      evmWeiDecimals: 6,
    });
  });
});
