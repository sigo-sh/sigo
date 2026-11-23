// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { FundingCapability } from "../../domain/funding-capability/FundingCapability";
import { bindModuleMockedFundsRuntime } from "../testing/bindModuleMockedFundsRuntime";
import { unitDepositAddressSession, useUnitDepositAddress } from "./useUnitDepositAddress";

const mocks = vi.hoisted(() => ({
  readUnitGeneratedAddress: vi.fn(),
}));

vi.mock("../../infrastructure/unit/HyperUnitCapabilityReader", () => ({
  readUnitGeneratedAddress: mocks.readUnitGeneratedAddress,
}));

vi.mock("../../infrastructure/unit/unitVendorConfig", () => ({
  getUnitVendorConfig: () => ({
    apiUrl: "https://api.hyperunit-testnet.xyz",
  }),
}));

/** Unit testnet `/gen/bitcoin/hyperliquid/btc/<master>` 实测返回（taproot bech32m，2026-10-11）。 */
const TESTNET_BTC_ADDRESS = "tb1pmzwd3hlc7qrjcedsxgrjfzeu7taevxrnz7cfqhn59ktea6cg656s88af78";
const OTHER_TESTNET_BTC_ADDRESS = "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx";

const MASTER_ADDRESS = "0x0000000000000000000000000000000000000abc" as Address;

const BTC_CAPABILITY: FundingCapability = {
  id: "unit-deposit:BTC:bitcoin",
  kind: "unit-deposit",
  direction: "deposit",
  asset: "BTC",
  chain: { id: "bitcoin", label: "Bitcoin" },
  form: "address",
  minimum: "0.0003",
  fee: { amount: "0.00001", asset: "BTC" },
  eta: "20m",
  route: null,
  vendorAssetSymbol: "btc",
};

/** 平台 runtime：testnet NetworkConfig（锁定，不随测试漂移）。 */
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

function render(options: Partial<Parameters<typeof useUnitDepositAddress>[0]> = {}) {
  return renderHook(
    () =>
      useUnitDepositAddress({
        capability: BTC_CAPABILITY,
        masterAddress: MASTER_ADDRESS,
        enabled: true,
        ...options,
      }),
    { wrapper },
  );
}

beforeEach(() => {
  mocks.readUnitGeneratedAddress.mockReset();
  unitDepositAddressSession.clear();
});

describe("useUnitDepositAddress", () => {
  it("前置条件不满足（无 capability / 无地址 / 未 enabled）⇒ unavailable，一次请求都不发", () => {
    const { result } = render({ capability: null });
    expect(result.current).toEqual({ status: "unavailable" });
    expect(mocks.readUnitGeneratedAddress).not.toHaveBeenCalled();

    render({ masterAddress: null });
    render({ enabled: false });
    expect(mocks.readUnitGeneratedAddress).not.toHaveBeenCalled();
  });

  it("请求进行中 ⇒ loading", () => {
    mocks.readUnitGeneratedAddress.mockReturnValue(new Promise(() => undefined));
    const { result } = render();
    expect(result.current).toEqual({ status: "loading" });
  });

  it("响应 OK ⇒ 直接采用 Unit 返回的地址（不验签，对齐官方）", async () => {
    mocks.readUnitGeneratedAddress.mockResolvedValue({
      address: TESTNET_BTC_ADDRESS,
      status: "OK",
    });
    const { result } = render();

    await waitFor(() =>
      expect(result.current).toEqual({ status: "ready", address: TESTNET_BTC_ADDRESS }),
    );
    expect(mocks.readUnitGeneratedAddress).toHaveBeenCalledWith(
      "https://api.hyperunit-testnet.xyz",
      {
        sourceChain: "bitcoin",
        destinationChain: "hyperliquid",
        asset: "btc",
        destinationAddress: MASTER_ADDRESS,
      },
    );
  });

  it("Unit API 读失败（网络层）⇒ unavailable，不带地址", async () => {
    mocks.readUnitGeneratedAddress.mockRejectedValue(new Error("network down"));
    const { result } = render();

    await waitFor(() => expect(result.current).toEqual({ status: "unavailable" }));
  });

  it("响应 status 非 OK ⇒ unavailable，即使带了地址也不展示", async () => {
    mocks.readUnitGeneratedAddress.mockResolvedValue({
      address: TESTNET_BTC_ADDRESS,
      status: "PENDING",
    });
    const { result } = render();

    await waitFor(() => expect(result.current).toEqual({ status: "unavailable" }));
  });

  it("响应地址为空 ⇒ unavailable", async () => {
    mocks.readUnitGeneratedAddress.mockResolvedValue({ address: "  ", status: "OK" });
    const { result } = render();

    await waitFor(() => expect(result.current).toEqual({ status: "unavailable" }));
  });

  it("🔴 地址格式不合规（不是这条链的地址）⇒ unavailable，不展示（SIGLA-1398 包 G）", async () => {
    mocks.readUnitGeneratedAddress.mockResolvedValue({
      address: "0x96E57B2D70d6f6Dc93C393f4E00e286385fb69eB",
      status: "OK",
    });
    const { result } = render();

    await waitFor(() => expect(result.current).toEqual({ status: "unavailable" }));
  });

  it("🔴 会话内同一 (chain, asset, master) 地址漂移 ⇒ 停止展示，reason=changed（SIGLA-1398 包 G）", async () => {
    mocks.readUnitGeneratedAddress.mockResolvedValue({
      address: TESTNET_BTC_ADDRESS,
      status: "OK",
    });
    const first = render();
    await waitFor(() =>
      expect(first.result.current).toEqual({ status: "ready", address: TESTNET_BTC_ADDRESS }),
    );

    // 重取（staleTime:0）拿到另一个合法格式的地址：不许覆盖展示。
    mocks.readUnitGeneratedAddress.mockResolvedValue({
      address: OTHER_TESTNET_BTC_ADDRESS,
      status: "OK",
    });
    const second = render();
    await waitFor(() =>
      expect(second.result.current).toEqual({ status: "unavailable", reason: "changed" }),
    );

    // 粘滞：之后又变回原值也不再可信。
    mocks.readUnitGeneratedAddress.mockResolvedValue({
      address: TESTNET_BTC_ADDRESS,
      status: "OK",
    });
    const third = render();
    await waitFor(() =>
      expect(third.result.current).toEqual({ status: "unavailable", reason: "changed" }),
    );
  });

  it("同一地址重取 ⇒ 仍 ready，不误报漂移", async () => {
    mocks.readUnitGeneratedAddress.mockResolvedValue({
      address: TESTNET_BTC_ADDRESS,
      status: "OK",
    });
    render();
    const again = render();
    await waitFor(() =>
      expect(again.result.current).toEqual({ status: "ready", address: TESTNET_BTC_ADDRESS }),
    );
  });
});
