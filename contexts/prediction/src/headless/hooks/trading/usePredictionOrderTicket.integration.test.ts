// @vitest-environment jsdom
/**
 * usePredictionOrderTicket —— Prediction 下单成品 interface 的接合证据。
 *
 * 真 account / balance / draft / readiness / session；只替换链、relayer、CLOB 与钱包会话这些外部边界。
 * 测试只通过最终 ticket 驱动，不直接调用内部草稿、门或 submitter。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import type { WalletClient } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { PolymarketChainReader } from "../../../application/PolymarketChainReader";
import { createClobWriteClient } from "../../../infrastructure/clob/clobWriteClient";
import { fetchTickSize } from "../../../infrastructure/clob/fetchTickSize";
import { fetchWalletDeployed } from "../../../infrastructure/relayer/fetchWalletDeployed";
import { createPolymarketWalletSession } from "../../../infrastructure/secure-client/polymarketWalletSession";
import type { PredictionRuntime } from "../../runtime/predictionRuntime";
import { PredictionRuntimeProvider } from "../../runtime/PredictionRuntimeProvider";
import { usePredictionOrderTicket } from "./usePredictionOrderTicket";

vi.mock("../../../infrastructure/clob/clobWriteClient", () => ({
  createClobWriteClient: vi.fn(),
}));
vi.mock("../../../infrastructure/clob/fetchTickSize", () => ({ fetchTickSize: vi.fn() }));
vi.mock("../../../infrastructure/relayer/fetchWalletDeployed", () => ({
  fetchWalletDeployed: vi.fn(),
}));
vi.mock("../../../infrastructure/secure-client/polymarketWalletSession", () => ({
  createPolymarketWalletSession: vi.fn(),
}));

const postOrder = vi.fn();
const runSetupStep = vi.fn();
const chainReader = {
  areDeployed: vi.fn<PolymarketChainReader["areDeployed"]>(),
  readPusdBalances: vi.fn<PolymarketChainReader["readPusdBalances"]>(),
  hasMissingTradingApprovals: vi.fn<PolymarketChainReader["hasMissingTradingApprovals"]>(),
} satisfies PolymarketChainReader;

const mockCreateWriteClient = vi.mocked(createClobWriteClient);
const mockFetchTickSize = vi.mocked(fetchTickSize);
const mockFetchWalletDeployed = vi.mocked(fetchWalletDeployed);
const mockCreateWalletSession = vi.mocked(createPolymarketWalletSession);

const OWNER = asAddress("0xf3C8F1547d59eAc81a679d834301A3E2ad5e9Ed0");
const TOKEN_ID = "prediction-token";

/** 取数 / 签名端点的 API origin 从平台运行时注入（ADR-0341）。 */
const platform = createTestPlatformRuntime();

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(
      RuntimeRegistryProvider,
      { create: () => [bindRuntime(platformRuntimeSlot, platform)] },
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          PredictionRuntimeProvider,
          { deps: { createRuntime: () => ({ chainReader }) as unknown as PredictionRuntime } },
          children,
        ),
      ),
    );
  };
}

function renderTicket() {
  return renderHook(
    () =>
      usePredictionOrderTicket({
        owner: OWNER,
        tokenId: TOKEN_ID,
        marketPrice: new BigNumber("0.62"),
        wallet: {
          getWalletClient: () => Promise.resolve({} as WalletClient),
          getAccessToken: () => Promise.resolve("access-token"),
        },
        builderCode: "builder-code",
      }),
    { wrapper: makeWrapper() },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  chainReader.areDeployed.mockImplementation((addresses) =>
    Promise.resolve(addresses.map(() => false)),
  );
  chainReader.readPusdBalances.mockImplementation((addresses) =>
    Promise.resolve(addresses.map(() => (addresses.length === 1 ? 100_000_000n : 0n))),
  );
  chainReader.hasMissingTradingApprovals.mockResolvedValue(false);
  mockFetchWalletDeployed.mockResolvedValue(true);
  mockFetchTickSize.mockResolvedValue(new BigNumber("0.01"));
  postOrder.mockResolvedValue({
    success: true,
    orderId: "order-1",
    status: "live",
    errorMsg: null,
  });
  mockCreateWriteClient.mockResolvedValue({ postOrder });
  mockCreateWalletSession.mockReturnValue({
    runStep: runSetupStep,
    withdraw: vi.fn(),
  });
});

describe("usePredictionOrderTicket", () => {
  it("只发布成品 setup 动作，caller 不能指定或越过步骤", async () => {
    mockFetchWalletDeployed.mockResolvedValue(false);
    const { result } = renderTicket();

    await waitFor(() => expect(result.current.primaryAction.kind).toBe("setup"));
    expect(result.current.setup.steps.map(({ step, status }) => [step, status])).toEqual([
      ["deploy", "active"],
      ["approve", "waiting"],
    ]);

    act(() => {
      if (result.current.primaryAction.kind === "setup") result.current.primaryAction.open();
    });
    expect(result.current.setup.isOpen).toBe(true);
    expect(result.current.setup.runNext).toHaveLength(0);
  });

  it("提交只收当前 ticket snapshot，单飞并返回稳定业务结果", async () => {
    const { result } = renderTicket();
    await waitFor(() => expect(result.current.primaryAction.kind).toBe("submit"));
    act(() => result.current.draft.setAmountText("10"));

    const action = result.current.primaryAction;
    expect(action.kind).toBe("submit");
    if (action.kind !== "submit" || action.run === null) throw new Error("提交动作未就绪");

    const first = action.run();
    const second = action.run();
    expect(second).toBe(first);
    await expect(first).resolves.toEqual({ kind: "placed", orderId: "order-1", status: "live" });
    expect(postOrder).toHaveBeenCalledTimes(1);
    expect(postOrder).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "limit", tokenId: TOKEN_ID, side: "BUY" }),
    );
  });

  it("签名前重新读取 readiness；状态变旧时拒绝，不触碰 CLOB", async () => {
    const { result } = renderTicket();
    await waitFor(() => expect(result.current.primaryAction.kind).toBe("submit"));
    act(() => result.current.draft.setAmountText("10"));
    mockFetchWalletDeployed.mockResolvedValue(false);

    const action = result.current.primaryAction;
    if (action.kind !== "submit" || action.run === null) throw new Error("提交动作未就绪");

    await expect(action.run()).resolves.toEqual({ kind: "rejected", reason: "setupRequired" });
    expect(mockFetchWalletDeployed).toHaveBeenCalledTimes(2);
    expect(postOrder).not.toHaveBeenCalled();
  });
});
