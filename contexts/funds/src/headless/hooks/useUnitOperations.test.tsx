// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { bindModuleMockedFundsRuntime } from "../testing/bindModuleMockedFundsRuntime";
import { useUnitOperations } from "./useUnitOperations";

const mocks = vi.hoisted(() => ({ readUnitOperations: vi.fn() }));

vi.mock("../../infrastructure/unit/HyperUnitCapabilityReader", () => ({
  readUnitOperations: mocks.readUnitOperations,
}));

const MASTER_ADDRESS = "0x0000000000000000000000000000000000000abc" as Address;

const platform = createTestPlatformRuntime();

function wrapper({ children }: PropsWithChildren) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return createElement(
    QueryClientProvider,
    { client },
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [bindRuntime(platformRuntimeSlot, platform), bindModuleMockedFundsRuntime()],
      },
      children,
    ),
  );
}

function render(options: Partial<Parameters<typeof useUnitOperations>[0]> = {}) {
  return renderHook(
    () => useUnitOperations({ masterAddress: MASTER_ADDRESS, enabled: true, ...options }),
    { wrapper },
  );
}

beforeEach(() => {
  mocks.readUnitOperations.mockReset();
});

describe("useUnitOperations", () => {
  it("无地址 / 未 enabled ⇒ 不发请求，返回空列表", () => {
    const { result } = render({ masterAddress: null });
    expect(result.current).toEqual({ operations: [], isLoading: false });
    expect(mocks.readUnitOperations).not.toHaveBeenCalled();
  });

  it("读到 operations 原样透出", async () => {
    const operation = {
      operationId: "op-1",
      state: "waitForSrcTxFinalization",
      asset: "btc",
      sourceChain: "bitcoin",
      destinationChain: "hyperliquid",
      sourceAmount: "10000000",
      destinationFeeAmount: "0",
      sourceTxHash: "hash",
      destinationTxHash: "",
      opCreatedAt: "2026-09-01T00:00:00Z",
    };
    mocks.readUnitOperations.mockResolvedValue([operation]);
    const { result } = render();

    await waitFor(() => expect(result.current.operations).toEqual([operation]));
    expect(mocks.readUnitOperations).toHaveBeenCalledWith(expect.any(String), MASTER_ADDRESS);
  });
});
