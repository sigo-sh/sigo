// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { FundingCapability } from "../../domain/funding-capability/FundingCapability";
import { bindModuleMockedFundsRuntime } from "../testing/bindModuleMockedFundsRuntime";
import { useUnitWithdrawAddress } from "./useUnitWithdrawAddress";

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

const DESTINATION = "bc1qexampledestinationaddress";

const BTC_WITHDRAW_CAPABILITY: FundingCapability = {
  id: "unit-withdraw:BTC:bitcoin",
  kind: "unit-withdraw",
  direction: "withdraw",
  asset: "BTC",
  chain: { id: "bitcoin", label: "Bitcoin" },
  form: "amount",
  minimum: "0.0003",
  fee: { amount: "0.00001", asset: "BTC" },
  eta: "14m",
  route: null,
  vendorAssetSymbol: "btc",
  coreToken: { name: "UNIT", tokenId: "0x5314ecc85ee6059955409e0da8d2bd31" },
};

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

function render(options: Partial<Parameters<typeof useUnitWithdrawAddress>[0]> = {}) {
  return renderHook(
    () =>
      useUnitWithdrawAddress({
        capability: BTC_WITHDRAW_CAPABILITY,
        destinationAddress: DESTINATION,
        enabled: true,
        ...options,
      }),
    { wrapper },
  );
}

beforeEach(() => {
  mocks.readUnitGeneratedAddress.mockReset();
});

describe("useUnitWithdrawAddress", () => {
  it("调用方未 enable（尚未提交表单）⇒ idle，一次请求都不发", () => {
    const { result } = render({ enabled: false });
    expect(result.current).toEqual({ status: "idle" });
    expect(mocks.readUnitGeneratedAddress).not.toHaveBeenCalled();
  });

  it("enabled 但前置条件不满足（无 capability / 无目的地址）⇒ unavailable，一次请求都不发", () => {
    render({ capability: null });
    render({ destinationAddress: null });
    render({ destinationAddress: "   " });
    expect(mocks.readUnitGeneratedAddress).not.toHaveBeenCalled();
  });

  it("请求进行中 ⇒ loading", () => {
    mocks.readUnitGeneratedAddress.mockReturnValue(new Promise(() => undefined));
    const { result } = render();
    expect(result.current).toEqual({ status: "loading" });
  });

  it("响应 OK ⇒ ready，直接采用 Unit 返回的 protocol address（不验签，ADR-0146）；方向反过来：sourceChain 恒 hyperliquid，destinationChain 取 capability.chain.id，destinationAddress 取用户填的外链地址", async () => {
    mocks.readUnitGeneratedAddress.mockResolvedValue({
      address: "0x1c498a93b145e7a73d69691e9023f6f308e1cc3f",
      status: "OK",
    });
    const { result } = render();

    await waitFor(() =>
      expect(result.current).toEqual({
        status: "ready",
        protocolAddress: "0x1c498a93b145e7a73d69691e9023f6f308e1cc3f",
      }),
    );
    expect(mocks.readUnitGeneratedAddress).toHaveBeenCalledWith(
      "https://api.hyperunit-testnet.xyz",
      {
        sourceChain: "hyperliquid",
        destinationChain: "bitcoin",
        asset: "btc",
        destinationAddress: DESTINATION,
      },
    );
  });

  it("Unit API 读失败（网络层）⇒ unavailable", async () => {
    mocks.readUnitGeneratedAddress.mockRejectedValue(new Error("network down"));
    const { result } = render();

    await waitFor(() => expect(result.current).toEqual({ status: "unavailable" }));
  });

  it("响应 status 非 OK ⇒ unavailable，不带地址", async () => {
    mocks.readUnitGeneratedAddress.mockResolvedValue({
      address: "",
      status: "PENDING",
    });
    const { result } = render();

    await waitFor(() => expect(result.current).toEqual({ status: "unavailable" }));
  });

  it("换目的地址会重新发请求（不是充值方向固定 master 地址那种跨会话缓存）", async () => {
    mocks.readUnitGeneratedAddress.mockResolvedValue({
      address: "",
      status: "PENDING",
    });
    const { result, rerender } = renderHook(
      (props: Partial<Parameters<typeof useUnitWithdrawAddress>[0]>) =>
        useUnitWithdrawAddress({
          capability: BTC_WITHDRAW_CAPABILITY,
          destinationAddress: DESTINATION,
          enabled: true,
          ...props,
        }),
      { wrapper, initialProps: {} },
    );

    await waitFor(() => expect(result.current.status).toBe("unavailable"));
    expect(mocks.readUnitGeneratedAddress).toHaveBeenCalledTimes(1);

    rerender({ destinationAddress: "bc1qanotherdestination" });
    await waitFor(() => expect(mocks.readUnitGeneratedAddress).toHaveBeenCalledTimes(2));
  });
});
