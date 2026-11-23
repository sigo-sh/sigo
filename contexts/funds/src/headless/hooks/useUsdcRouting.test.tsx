// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { NetworkConfig } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { bindModuleMockedFundsRuntime } from "../testing/bindModuleMockedFundsRuntime";
import { useUsdcRouting } from "./useUsdcRouting";

const mocks = vi.hoisted(() => ({ readUsdcRouting: vi.fn() }));

vi.mock("../../infrastructure/UsdcRoutingReader", () => ({
  readUsdcRouting: mocks.readUsdcRouting,
}));

function fakeNetwork(overrides: {
  network?: "mainnet" | "testnet";
  cctpFundingEnabled?: boolean;
}): NetworkConfig {
  const { network = "testnet", cctpFundingEnabled = true } = overrides;
  return {
    getCurrentNetwork: () => network,
    getEndpoint: () => "https://api.hyperliquid-testnet.xyz",
    isCctpFundingEnabled: () => cctpFundingEnabled,
  } as unknown as NetworkConfig;
}

function wrapperFor(network: NetworkConfig) {
  const platform = createTestPlatformRuntime({ network });
  return function wrapper({ children }: PropsWithChildren) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    return createElement(
      QueryClientProvider,
      { client },
      createElement(
        RuntimeRegistryProvider,
        {
          create: () => [
            bindRuntime(platformRuntimeSlot, platform),
            bindModuleMockedFundsRuntime(),
          ],
        },
        children,
      ),
    );
  };
}

beforeEach(() => {
  mocks.readUsdcRouting.mockReset();
});

describe("useUsdcRouting", () => {
  it("initialData 恒给 Legacy 占位，读还没回来时消费方也有值可用", () => {
    mocks.readUsdcRouting.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useUsdcRouting(), {
      wrapper: wrapperFor(fakeNetwork({})),
    });

    expect(result.current.data).toEqual({
      depositRouteId: "legacy-bridge",
      withdrawalRouteId: "legacy-bridge",
    });
  });

  it("读成功后按方向刷新为真实默认", async () => {
    mocks.readUsdcRouting.mockResolvedValue({ depositRoute: "cctp", withdrawalRoute: "bridge" });
    const { result } = renderHook(() => useUsdcRouting(), {
      wrapper: wrapperFor(fakeNetwork({})),
    });

    await waitFor(() =>
      expect(result.current.data).toEqual({
        depositRouteId: "cctp",
        withdrawalRouteId: "legacy-bridge",
      }),
    );
  });

  it("读失败时不设 error，回落 Legacy——本读的失败模式就是按 Legacy 处理", async () => {
    mocks.readUsdcRouting.mockRejectedValue(new Error("network down"));
    const { result } = renderHook(() => useUsdcRouting(), {
      wrapper: wrapperFor(fakeNetwork({})),
    });

    await waitFor(() =>
      expect(result.current.data).toEqual({
        depositRouteId: "legacy-bridge",
        withdrawalRouteId: "legacy-bridge",
      }),
    );
    expect(result.current.error).toBeNull();
  });

  it("ADR-0106 安全门：mainnet 即便读到 cctp 仍按 Legacy", async () => {
    mocks.readUsdcRouting.mockResolvedValue({ depositRoute: "cctp", withdrawalRoute: "cctp" });
    const { result } = renderHook(() => useUsdcRouting(), {
      wrapper: wrapperFor(fakeNetwork({ network: "mainnet", cctpFundingEnabled: false })),
    });

    await waitFor(() =>
      expect(result.current.data).toEqual({
        depositRouteId: "legacy-bridge",
        withdrawalRouteId: "legacy-bridge",
      }),
    );
  });
});
