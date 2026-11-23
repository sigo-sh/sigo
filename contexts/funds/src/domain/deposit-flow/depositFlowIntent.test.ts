import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { createCoreEvmTransferAsset } from "../CoreEvmTransferAsset";
import { getFundingRoutes, type FundingRoute } from "../FundingRoute";
import { resolveUsdcRouting } from "../usdcRouting";
import { depositFlowIntentFor } from "./depositFlowIntent";

const network = {
  getCurrentNetwork: () => "testnet" as const,
  getChainId: () => 421614,
  getRpcUrl: () => "https://example.invalid",
  getUsdcDecimals: () => 6,
  getMinDepositUsdc: () => "5",
  getCircleUsdcAddress: () => "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d" as Address,
  getCctpExtensionAddress: () => "0x8E4e3d0E95C1bEC4F3eC7F69aa48473E0Ab6eB8D" as Address,
  getCctpForwarderAddress: () => "0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2" as Address,
  getCoreDepositWalletAddress: () => "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206" as Address,
  getHyperEvmRpcUrl: () => "https://rpc.hyperliquid-testnet.xyz/evm",
  getHyperEvmChainId: () => 998,
  getLegacyUsdcAddress: () => "0x1baAbB04529D43a73232B713C0FE471f7c7334d5" as Address,
  getLegacyBridgeAddress: () => "0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89" as Address,
  isCctpFundingEnabled: () => true,
};

function routesFor(asset: Parameters<typeof getFundingRoutes>[3] = undefined) {
  return getFundingRoutes(
    network,
    "deposit",
    resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
    asset,
  );
}

function route(id: FundingRoute["id"], asset?: Parameters<typeof getFundingRoutes>[3]) {
  const found = routesFor(asset).find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`route ${id} not available`);
  return found;
}

function hyperEvmUsdc() {
  const availability = createCoreEvmTransferAsset({
    name: "USDC",
    tokenIndex: 0,
    tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
    coreWeiDecimals: 8,
    evmContract: { address: "0xB68b48EF4A65e2c4A55D6a5B5D6E7E75Fb6A9d3f", extraWeiDecimals: -2 },
    isHyperEvmNative: false,
    coreDepositWallet: {
      walletAddress: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
      usdcAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
    },
  });
  if (!availability.available) throw new Error("fixture asset unavailable");
  return availability.asset;
}

describe("depositFlowIntentFor", () => {
  it("CCTP：金额规范化，手续费上界取 Circle fee", () => {
    expect(depositFlowIntentFor(route("cctp"), "9.950000", "0.2", "wallet")).toEqual({
      amount: "9.95",
      asset: "USDC",
      sourceNetwork: "arbitrum",
      routeId: "cctp",
      origin: "wallet",
      maxFeeUsdc: "0.2",
      coreSystemAddress: null,
    });
  });

  it("Legacy：手续费上界恒 0，来源按调用方给", () => {
    expect(
      depositFlowIntentFor(route("legacy-bridge"), "5", null, "receive-address"),
    ).toMatchObject({ routeId: "legacy-bridge", maxFeeUsdc: "0", origin: "receive-address" });
  });

  it("HyperEVM：来源 hyperevm、无手续费，带 USDC 的 system address 供入账匹配（ADR-0158）", () => {
    expect(depositFlowIntentFor(route("hyperevm", hyperEvmUsdc()), "5.10", null, "wallet")).toEqual(
      {
        amount: "5.1",
        asset: "USDC",
        sourceNetwork: "hyperevm",
        routeId: "hyperevm",
        origin: "wallet",
        maxFeeUsdc: "0",
        coreSystemAddress: "0x2000000000000000000000000000000000000000",
      },
    );
  });
});
