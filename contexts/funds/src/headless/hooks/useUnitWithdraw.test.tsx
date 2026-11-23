// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import {
  createCoreTokenSendAsset,
  type CoreTokenSendSpotAsset,
} from "../../domain/core-token-send/CoreTokenSendAsset";
import { WithdrawWriteError } from "../../domain/withdraw/WithdrawError";
import { bindModuleMockedFundsRuntime } from "../testing/bindModuleMockedFundsRuntime";
import { useUnitWithdraw } from "./useUnitWithdraw";

const mocks = vi.hoisted(() => ({
  executeUnitWithdraw: vi.fn(),
}));

vi.mock("../../infrastructure/FundsExchangeClient", () => ({
  createFundsExchange: () => ({ spotSend: vi.fn() }),
}));

vi.mock("../../infrastructure/unit/UnitWithdrawExecutor", async (importActual) => ({
  ...(await importActual<typeof import("../../infrastructure/unit/UnitWithdrawExecutor")>()),
  executeUnitWithdraw: mocks.executeUnitWithdraw,
}));

const WALLET: SessionWallet = {
  address: "0x1111111111111111111111111111111111111111",
  custody: "phone",
  label: "Master",
  getEthereumProvider: vi.fn(),
  switchChain: vi.fn(),
};

const PROTOCOL_ADDRESS = "0x1c498a93b145e7a73d69691e9023f6f308e1cc3f" as const;

function makeUbtcAsset(): CoreTokenSendSpotAsset {
  const asset = createCoreTokenSendAsset({
    name: "UBTC",
    tokenIndex: 5,
    tokenId: "0x8f254b963e8468305d409b33aa137c67",
    weiDecimals: 8,
    isHyperEvmNative: false,
  });
  if (asset === null) throw new Error("test fixture asset is null");
  return asset;
}

/** 测试自持的平台 runtime NetworkConfig：用例按需切网，不碰 shared-kernel 单例。 */
const network = new NetworkConfig(null);
const platform = createTestPlatformRuntime({ network });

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

beforeEach(() => {
  mocks.executeUnitWithdraw.mockReset();
  // Unit 提现闸只在 testnet 开（mainnet fail closed），常规用例跑在 testnet。
  network.switchNetwork("testnet");
});

describe("useUnitWithdraw", () => {
  it("🔴 kill switch 关闭（mainnet）⇒ 签名前 preDispatch 拒绝，从不调用执行器（SIGLA-1398 包 B）", async () => {
    network.switchNetwork("mainnet");
    const { result } = renderHook(
      () =>
        useUnitWithdraw({
          wallet: WALLET,
          asset: makeUbtcAsset(),
          maximum: new BigNumber("1"),
          minimum: new BigNumber("0.0001"),
          protocolAddress: PROTOCOL_ADDRESS,
          afterWrite: vi.fn(),
        }),
      { wrapper },
    );

    const failure = (await result.current
      .mutateAsync({ amount: "0.001" })
      .catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect(failure.kind).toBe("preDispatch");
    expect(mocks.executeUnitWithdraw).not.toHaveBeenCalled();
  });

  it("钱包未就绪时抛 preDispatch 错误，且从不调用执行器（零 wire）", async () => {
    const { result } = renderHook(
      () =>
        useUnitWithdraw({
          wallet: null,
          asset: makeUbtcAsset(),
          maximum: new BigNumber("1"),
          minimum: new BigNumber("0.0001"),
          protocolAddress: PROTOCOL_ADDRESS,
          afterWrite: vi.fn(),
        }),
      { wrapper },
    );

    const failure = (await result.current
      .mutateAsync({ amount: "0.001" })
      .catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect(failure.kind).toBe("preDispatch");
    expect(mocks.executeUnitWithdraw).not.toHaveBeenCalled();
  });

  it("目的地址尚未解析（protocolAddress=null）时抛 preDispatch 错误，且从不调用执行器", async () => {
    const { result } = renderHook(
      () =>
        useUnitWithdraw({
          wallet: WALLET,
          asset: makeUbtcAsset(),
          maximum: new BigNumber("1"),
          minimum: new BigNumber("0.0001"),
          protocolAddress: null,
          afterWrite: vi.fn(),
        }),
      { wrapper },
    );

    const failure = (await result.current
      .mutateAsync({ amount: "0.001" })
      .catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect(failure.kind).toBe("preDispatch");
    expect(mocks.executeUnitWithdraw).not.toHaveBeenCalled();
  });

  it("钱包与 protocol address 均就绪时转发给执行器", async () => {
    const asset = makeUbtcAsset();
    const maximum = new BigNumber("1");
    mocks.executeUnitWithdraw.mockResolvedValue({
      amount: "0.001",
      destination: PROTOCOL_ADDRESS,
    });

    const afterWrite = vi.fn();
    const { result } = renderHook(
      () =>
        useUnitWithdraw({
          wallet: WALLET,
          asset,
          maximum,
          minimum: new BigNumber("0.0001"),
          protocolAddress: PROTOCOL_ADDRESS,
          afterWrite,
        }),
      { wrapper },
    );

    result.current.mutate({ amount: "0.001" });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mocks.executeUnitWithdraw).toHaveBeenCalledWith(
      expect.objectContaining({
        asset,
        protocolAddress: PROTOCOL_ADDRESS,
        amount: "0.001",
        maximum,
      }),
    );
    expect(afterWrite).toHaveBeenCalledTimes(1);
  });

  it("执行失败也调写后回读（结果未知档可能已发出，不回读就按陈旧 spot 余额再提）", async () => {
    mocks.executeUnitWithdraw.mockRejectedValue(new Error("unknown outcome"));
    const afterWrite = vi.fn();
    const { result } = renderHook(
      () =>
        useUnitWithdraw({
          wallet: WALLET,
          asset: makeUbtcAsset(),
          maximum: new BigNumber("1"),
          minimum: new BigNumber("0.0001"),
          protocolAddress: PROTOCOL_ADDRESS,
          afterWrite,
        }),
      { wrapper },
    );

    result.current.mutate({ amount: "0.001" });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(afterWrite).toHaveBeenCalledTimes(1);
  });
});
