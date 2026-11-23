// @vitest-environment jsdom
/**
 * 持仓逐 DEX 新鲜度读口（SIG-69，ADR-0324 决定 3）：WS 在推 ⇒ 每个 DEX `fresh`；WS 静默超时 ⇒ 转 stale，
 * HTTP 兜底只查到的 DEX（`""` 恒在）回 `fresh`，表外 DEX `lost`——与 feed 级推送流新鲜度是两个维度。
 */
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { usePerpsDexPositions } from "./usePerpsDexPositions";

const ADDRESS = "0x7fea6971eb1663623690edbb779a05dd9440d824" as const;

function dexState(accountValue: string) {
  const summary = {
    accountValue,
    totalNtlPos: "0",
    totalRawUsd: accountValue,
    totalMarginUsed: "0",
  };
  return {
    marginSummary: summary,
    crossMarginSummary: summary,
    crossMaintenanceMarginUsed: "0",
    withdrawable: accountValue,
    assetPositions: [],
    time: 1,
  };
}

function makeHarness() {
  const sdk = new FakeSubscriptionClient();
  const infoClient = {
    allPerpMetas: vi.fn().mockResolvedValue([
      { collateralToken: 0, universe: [], marginTables: [] },
      { collateralToken: 360, universe: [], marginTables: [] },
    ]),
    perpDexs: vi.fn().mockResolvedValue([null, { name: "xyz" }]),
    clearinghouseState: vi.fn(() => Promise.resolve(dexState("5"))),
  } as unknown as InfoClient;
  const deps = {
    infoClient,
    ...sdk.realtime(),
    network: "mainnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
    </QueryClientProvider>
  );
  return { sdk, wrapper };
}

async function tick(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("usePerpsDexPositions.freshnessOfDex（SIG-69）", () => {
  it("🔴 WS 全量帧到达 ⇒ 主 DEX 与 HIP-3 都 fresh；allDexsClearinghouseState 静默后 HTTP 兜底接管，表外 DEX lost", async () => {
    const { sdk, wrapper } = makeHarness();
    const { result } = renderHook(() => usePerpsDexPositions(ADDRESS, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });
    await tick(0);
    act(() =>
      sdk.push(
        "allDexsClearinghouseState",
        { user: ADDRESS },
        {
          user: ADDRESS,
          clearinghouseStates: [
            ["", dexState("1000")],
            ["xyz", dexState("300")],
          ],
        },
      ),
    );
    expect(result.current.freshnessOfDex(null)).toBe("fresh");
    expect(result.current.freshnessOfDex("xyz")).toBe("fresh");

    await tick(13_000);
    // 兜底接管后逐 DEX 判定：主 DEX 恒在名单且查到 ⇒ fresh；不在轮询名单（上限 / 无持仓）的 DEX 一律 lost，
    // 不能借 feed 级态蒙混成 fresh。
    expect(result.current.freshnessOfDex(null)).toBe("fresh");
    expect(result.current.freshnessOfDex("zzz-unpolled")).toBe("lost");
  });
});
