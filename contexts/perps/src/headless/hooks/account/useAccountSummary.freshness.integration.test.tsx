// @vitest-environment jsdom
/**
 * 账户摘要新鲜度只看自己的两条 raw key（SIG-64，ADR-0324 决定 5）。
 *
 * 原缺陷（SIG-50 背景）：旧 `useAccountStream` 的健康判据按地址合并，`spotState` 帧到达时用旧 perp
 * 重发摘要并记一次心跳，`openOrders` 帧也记心跳——`clearinghouseState` 单独断掉时健康恒真，摘要的
 * 5s HTTP 兜底永远不启动，持仓 / 保证金冻结在最后一帧。
 *
 * 真 transport + 真 channel 解码 + 真 feed + 真读 hook，替身只在 SDK 层（`FakeSubscriptionClient`）
 * 与 HTTP（`InfoClient` 桩）。
 */
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { useAccountSummary, useOpenOrders } from "./useAccountRead";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

function perpState(accountValue: string) {
  return {
    marginSummary: {
      accountValue,
      totalNtlPos: "0",
      totalRawUsd: accountValue,
      totalMarginUsed: "0",
    },
    crossMarginSummary: {
      accountValue,
      totalNtlPos: "0",
      totalRawUsd: accountValue,
      totalMarginUsed: "0",
    },
    crossMaintenanceMarginUsed: "0",
    withdrawable: accountValue,
    assetPositions: [],
    time: 0,
  };
}

const SPOT_STATE = { balances: [] };

function makeHarness() {
  const sdk = new FakeSubscriptionClient();
  // HTTP 兜底读回的权威值固定为 99，WS 冻结前的最后一帧是 10：一眼区分数据来自哪条源。
  const clearinghouseState = vi.fn(() => Promise.resolve(perpState("99")));
  const spotClearinghouseState = vi.fn(() => Promise.resolve(SPOT_STATE));
  const frontendOpenOrders = vi.fn(() => Promise.resolve([]));
  const infoClient = {
    clearinghouseState,
    spotClearinghouseState,
    frontendOpenOrders,
    openOrders: frontendOpenOrders,
  } as unknown as InfoClient;
  const deps = {
    infoClient,
    ...sdk.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
    </QueryClientProvider>
  );
  return { sdk, clearinghouseState, wrapper };
}

function pushPerp(sdk: FakeSubscriptionClient, accountValue: string): void {
  sdk.push(
    "clearinghouseState",
    { user: USER },
    { user: USER, clearinghouseState: perpState(accountValue) },
  );
}
function pushSpot(sdk: FakeSubscriptionClient): void {
  sdk.push("spotState", { user: USER }, { user: USER, spotState: SPOT_STATE });
}
function pushOpenOrders(sdk: FakeSubscriptionClient): void {
  sdk.push("openOrders", { user: USER, dex: "ALL_DEXS" }, { user: USER, orders: [] });
}

async function tick(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("账户摘要新鲜度（SIG-64）", () => {
  it("🔴 只停 clearinghouseState、spotState 与 openOrders 照常推：12s 后摘要转 stale 并启动 HTTP 兜底", async () => {
    const { sdk, clearinghouseState, wrapper } = makeHarness();
    const { result } = renderHook(
      () => ({
        summary: useAccountSummary(USER, ACTIVE_MARKET_DATA_DEMAND),
        orders: useOpenOrders(USER, ACTIVE_MARKET_DATA_DEMAND),
      }),
      { wrapper },
    );
    await tick(0);

    act(() => {
      pushPerp(sdk, "10");
      pushSpot(sdk);
      pushOpenOrders(sdk);
    });
    await tick(16);
    expect(result.current.summary.data?.accountValue.toString()).toBe("10");
    const httpBeforeOutage = clearinghouseState.mock.calls.length;

    // perp 那路断了；另两路每秒照推（spot 帧会拿旧 perp 重发摘要）。
    for (let second = 0; second < 13; second += 1) {
      act(() => {
        pushSpot(sdk);
        pushOpenOrders(sdk);
      });
      await tick(1_000);
    }

    expect(result.current.summary.freshness).toBe("stale");
    expect(clearinghouseState.mock.calls.length).toBeGreaterThan(httpBeforeOutage);
    expect(result.current.summary.data?.accountValue.toString()).toBe("99");
    // 别的 channel 的帧续不了命：挂单照样 fresh，摘要不回 fresh。
    expect(result.current.orders.freshness).toBe("fresh");

    // 兜底持续：spot 帧不能掐掉轮询，也不能拿旧 perp 盖回 HTTP 的值。
    const httpAfterTakeover = clearinghouseState.mock.calls.length;
    for (let second = 0; second < 6; second += 1) {
      act(() => {
        pushSpot(sdk);
        pushOpenOrders(sdk);
      });
      await tick(1_000);
    }
    expect(clearinghouseState.mock.calls.length).toBeGreaterThan(httpAfterTakeover);
    expect(result.current.summary.data?.accountValue.toString()).toBe("99");

    // perp 恢复：新帧接管，回 fresh。
    act(() => {
      pushPerp(sdk, "11");
    });
    await tick(16);
    expect(result.current.summary.freshness).toBe("fresh");
    expect(result.current.summary.data?.accountValue.toString()).toBe("11");
  });
});
