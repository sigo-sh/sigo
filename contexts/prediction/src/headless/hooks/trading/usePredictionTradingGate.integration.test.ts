// @vitest-environment jsdom
/**
 * usePredictionTradingGate —— hook → relayer fetch 的接线（取数契约本身在 fetchWalletDeployed 测里）。
 *
 * 盯：① active=null 不发请求（NotReady）；② 未部署 → NeedsEnableTrading + [deploy,approve]；
 * ③ 已部署且授权齐全 → Ready + []（链上公开读、零签名）。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { PolymarketChainReader } from "../../../application/PolymarketChainReader";
import { PolymarketWallet } from "../../../domain/entities/PolymarketWallet";
import { PredictionAccount } from "../../../domain/entities/PredictionAccount";
import { fetchWalletDeployed } from "../../../infrastructure/relayer/fetchWalletDeployed";
import type { PredictionRuntime } from "../../runtime/predictionRuntime";
import { PredictionRuntimeProvider } from "../../runtime/PredictionRuntimeProvider";
import { usePredictionTradingGate } from "./usePredictionTradingGate";

vi.mock("../../../infrastructure/relayer/fetchWalletDeployed", () => ({
  fetchWalletDeployed: vi.fn(),
}));

const mockDeployed = vi.mocked(fetchWalletDeployed);
const mockHasMissingTradingApprovals = vi.fn<PolymarketChainReader["hasMissingTradingApprovals"]>();

const runtime = {
  chainReader: {
    areDeployed: () => Promise.resolve([]),
    readPusdBalances: () => Promise.resolve([]),
    hasMissingTradingApprovals: mockHasMissingTradingApprovals,
  } satisfies PolymarketChainReader,
};

const OWNER = asAddress("0xf3C8F154abFD7Ce8Dc860C2Fe9Ddc0F6CE0E9c4f");
const WALLET = asAddress("0x7f25d6b5842b495d2955e62e088bcfb560b36d04");
const active = new PredictionAccount({
  wallet: new PolymarketWallet({ address: WALLET, kind: "deposit-wallet-beacon", owner: OWNER }),
  deployed: false,
  pusdUnits: "0",
});

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client },
      createElement(
        PredictionRuntimeProvider,
        { deps: { createRuntime: () => runtime as unknown as PredictionRuntime } },
        children,
      ),
    );
  };
}

afterEach(() => {
  mockDeployed.mockReset();
  mockHasMissingTradingApprovals.mockReset();
});

beforeEach(() => {
  mockHasMissingTradingApprovals.mockResolvedValue(false);
});

describe("usePredictionTradingGate", () => {
  it("active=null → NotReady，不查 relayer", () => {
    const { result } = renderHook(() => usePredictionTradingGate({ active: null }), {
      wrapper: makeWrapper(),
    });
    expect(result.current.gate).toBe("NotReady");
    expect(mockDeployed).not.toHaveBeenCalled();
  });

  it("未部署 → NeedsEnableTrading + [deploy, approve]", async () => {
    mockDeployed.mockResolvedValue(false);
    const { result } = renderHook(() => usePredictionTradingGate({ active }), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => expect(result.current.gate).toBe("NeedsEnableTrading"));
    expect(result.current.steps).toEqual(["deploy", "approve"]);
    expect(mockDeployed).toHaveBeenCalledWith({ address: WALLET });
  });

  it("已部署且授权齐全 → Ready + []", async () => {
    mockDeployed.mockResolvedValue(true);
    const { result } = renderHook(() => usePredictionTradingGate({ active }), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => expect(result.current.gate).toBe("Ready"));
    expect(result.current.steps).toEqual([]);
    expect(mockHasMissingTradingApprovals).toHaveBeenCalledWith(WALLET);
  });
});
