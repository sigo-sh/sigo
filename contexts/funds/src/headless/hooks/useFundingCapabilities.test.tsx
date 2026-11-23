// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import { fundingCapabilityAssets } from "../../domain/funding-capability/FundingCapability";
import type { FundingCapabilityManifestEntry } from "../../domain/funding-capability/fundingCapabilityManifest";
import { getFundingRoutes } from "../../domain/FundingRoute";
import { resolveUsdcRouting } from "../../domain/usdcRouting";
import { bindModuleMockedFundsRuntime } from "../testing/bindModuleMockedFundsRuntime";
import { useFundingCapabilities } from "./useFundingCapabilities";

const mocks = vi.hoisted(() => ({ readUnitVendorQuotes: vi.fn() }));

vi.mock("../../infrastructure/unit/HyperUnitCapabilityReader", () => ({
  readUnitVendorQuotes: mocks.readUnitVendorQuotes,
}));

const NETWORK = {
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

const MANIFEST: readonly FundingCapabilityManifestEntry[] = [
  {
    kind: "unit-deposit",
    asset: "BTC",
    chain: { id: "bitcoin", label: "Bitcoin" },
    quoteKey: "bitcoin",
    minimum: "0.0003",
    feeAsset: "BTC",
  },
];

function wrapper({ children }: PropsWithChildren) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return createElement(
    QueryClientProvider,
    { client },
    createElement(
      RuntimeRegistryProvider,
      { create: () => [bindModuleMockedFundsRuntime()] },
      children,
    ),
  );
}

function render(options: Partial<Parameters<typeof useFundingCapabilities>[0]> = {}) {
  return renderHook(
    () =>
      useFundingCapabilities({
        direction: "deposit",
        routes: getFundingRoutes(
          NETWORK,
          "deposit",
          resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
        ),
        authorization: { unit: false, usdtSwap: false },
        network: "testnet",
        launchAssets: null,
        vendorApiUrl: "https://api.hyperunit-testnet.xyz",
        manifest: MANIFEST,
        ...options,
      }),
    { wrapper },
  );
}

beforeEach(() => {
  mocks.readUnitVendorQuotes.mockReset();
  mocks.readUnitVendorQuotes.mockResolvedValue({
    quotes: new Map([
      [
        "bitcoin",
        { depositFee: "0.00001", withdrawalFee: "0.00002", depositEta: "20m", withdrawalEta: "8m" },
      ],
    ]),
  });
});

describe("useFundingCapabilities", () => {
  it("未授权时一次 vendor 请求都不发，只发布 USDC", async () => {
    const { result } = render();

    await waitFor(() => expect(result.current.isVendorPending).toBe(false));
    expect(mocks.readUnitVendorQuotes).not.toHaveBeenCalled();
    expect(fundingCapabilityAssets(result.current.published)).toEqual(["USDC"]);
    expect(result.current.rejected[0]?.reason).toBe("vendor-not-authorized");
  });

  it("manifest 为空时即便已授权也不查 vendor", async () => {
    const { result } = render({ authorization: { unit: true, usdtSwap: true }, manifest: [] });

    await waitFor(() => expect(result.current.isVendorPending).toBe(false));
    expect(mocks.readUnitVendorQuotes).not.toHaveBeenCalled();
    expect(fundingCapabilityAssets(result.current.published)).toEqual(["USDC"]);
  });

  it("授权 + manifest + 报价齐备才发布 vendor 资产", async () => {
    const { result } = render({ authorization: { unit: true, usdtSwap: false } });

    await waitFor(() =>
      expect(fundingCapabilityAssets(result.current.published)).toEqual(["USDC", "BTC"]),
    );
    expect(result.current.published[2]).toMatchObject({
      kind: "unit-deposit",
      form: "address",
      minimum: "0.0003",
      eta: "20m",
    });
  });

  it("报价读失败 ⇒ vendor 能力 fail closed，USDC 照旧可用", async () => {
    mocks.readUnitVendorQuotes.mockRejectedValue(new Error("vendor down"));
    const { result } = render({ authorization: { unit: true, usdtSwap: false } });

    await waitFor(() => expect(result.current.isVendorPending).toBe(false));
    expect(fundingCapabilityAssets(result.current.published)).toEqual(["USDC"]);
    expect(result.current.rejected[0]?.reason).toBe("vendor-quotes-unavailable");
  });

  it("报价加载中不抢跑：pending 期间 vendor 资产不出现", () => {
    mocks.readUnitVendorQuotes.mockReturnValue(new Promise(() => undefined));
    const { result } = render({ authorization: { unit: true, usdtSwap: false } });

    expect(result.current.isVendorPending).toBe(true);
    expect(fundingCapabilityAssets(result.current.published)).toEqual(["USDC"]);
  });
});
