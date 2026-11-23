import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { getDefaultFundingRoute, getFundingRoutes } from "../../domain/FundingRoute";
import { resolveUsdcRouting } from "../../domain/usdcRouting";
import { readCctpWithdrawFee } from "./CctpWithdrawFeeReader";

const route = getDefaultFundingRoute(
  getFundingRoutes(
    {
      getCurrentNetwork: () => "testnet",
      getChainId: () => 421614,
      getRpcUrl: () => "https://arbitrum.invalid",
      getUsdcDecimals: () => 6,
      getMinDepositUsdc: () => "5",
      getCircleUsdcAddress: () => "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d" as Address,
      getCctpExtensionAddress: () => "0x8E4e3d0E95C1bEC4F3eC7F69aa48473E0Ab6eB8D" as Address,
      getCctpForwarderAddress: () => "0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2" as Address,
      getCoreDepositWalletAddress: () => "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206" as Address,
      getHyperEvmRpcUrl: () => "https://hyperevm.invalid",
      getHyperEvmChainId: () => 998,
      getLegacyUsdcAddress: () => "0x1baAbB04529D43a73232B713C0FE471f7c7334d5" as Address,
      getLegacyBridgeAddress: () => "0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89" as Address,
      isCctpFundingEnabled: () => true,
    },
    "withdraw",
    resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
  ),
);

describe("readCctpWithdrawFee", () => {
  it("把 CoreDepositWallet units 转成 human USDC", async () => {
    if (route.id !== "cctp") throw new Error("expected CCTP route");
    const request = vi.fn().mockResolvedValue(200000n);
    expect((await readCctpWithdrawFee(route, request)).toFixed()).toBe("0.2");
  });

  it("非 bigint 响应 fail closed", async () => {
    if (route.id !== "cctp") throw new Error("expected CCTP route");
    await expect(readCctpWithdrawFee(route, vi.fn().mockResolvedValue("200000"))).rejects.toThrow(
      "Invalid CoreDepositWallet fee response",
    );
  });
});
