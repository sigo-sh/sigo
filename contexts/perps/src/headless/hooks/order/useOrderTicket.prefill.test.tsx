// @vitest-environment jsdom
/**
 * 下单预填闸（SIG-67，ADR-0324 决定 7）。
 *
 * 真 transport + 真 feed + 真 hook，替身只在 SDK（`FakeSubscriptionClient`）与 HTTP（fetch 桩）。
 * - 行情 / 盘口 / 账户任一依赖非 `fresh` 时 controller 不给预填；
 * - 提交不因 stale 禁用（本文件只碰预填字段，不碰 verdict）。
 */
import type { ReactNode } from "react";
import { HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountSessionProvider, type AccountContextValue } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  asAddress,
  HyperliquidTransport,
  type HyperliquidConnectionStatus,
  type HyperliquidConnectionStatusSource,
} from "@sigla/shared-kernel";
import {
  createTestPlatformRuntime,
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { seedOrderDraft } from "../../../testing";
import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { useOrderTicket } from "./useOrderTicket";

const USER = asAddress("0x1111111111111111111111111111111111111111");
const readNoOtherChase = () => 0;

const btcMarket = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

const auth = {
  masterWallet: null,
  agentWallet: null,
  state: { kind: "SignedOut" },
} as AccountContextValue;

function perpState(): Record<string, unknown> {
  const summary = {
    accountValue: "1000",
    totalNtlPos: "0",
    totalRawUsd: "1000",
    totalMarginUsed: "0",
  };
  return {
    marginSummary: summary,
    crossMarginSummary: summary,
    crossMaintenanceMarginUsed: "0",
    withdrawable: "1000",
    assetPositions: [],
    time: 0,
  };
}

function makeConnection(initial: HyperliquidConnectionStatus = "online") {
  let status = initial;
  const listeners = new Set<() => void>();
  const source: HyperliquidConnectionStatusSource = {
    getSnapshot: () => status,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    set(next: HyperliquidConnectionStatus) {
      status = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

function environment(connection = makeConnection()) {
  const sdk = new FakeSubscriptionClient();
  const transport = new HyperliquidTransport({ connection: connection.source });
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body));
    if (request.type === "l2Book")
      return Response.json({ coin: request.coin, time: 1, levels: [[], []] });
    if (request.type === "clearinghouseState")
      return Response.json({ user: USER, clearinghouseState: perpState() });
    if (request.type === "spotClearinghouseState") return Response.json({ balances: [] });
    if (request.type === "frontendOpenOrders") return Response.json([]);
    if (request.type === "userFees")
      return Response.json({
        userCrossRate: "0.00045",
        userAddRate: "0.00015",
        activeReferralDiscount: "0",
        activeStakingDiscount: "0",
      });
    throw new Error(`Unexpected info ${request.type}`);
  });
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const deps = {
    infoClient: new InfoClient({ transport: new HttpTransport() }),
    ...sdk.realtime(transport),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const platform = createTestPlatformRuntime();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={query}>
      <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
        <AccountSessionProvider value={auth}>
          <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
        </AccountSessionProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  return { wrapper, sdk, connection };
}

function pushMid(sdk: FakeSubscriptionClient, mid: string): void {
  sdk.push(
    "activeAssetCtx",
    { coin: "BTC" },
    {
      coin: "BTC",
      ctx: {
        midPx: mid,
        markPx: mid,
        funding: "0",
        openInterest: "1",
        prevDayPx: mid,
        dayNtlVlm: "1",
        oraclePx: mid,
      },
    },
  );
}

function pushAccount(sdk: FakeSubscriptionClient): void {
  sdk.push("clearinghouseState", { user: USER }, { user: USER, clearinghouseState: perpState() });
  sdk.push("spotState", { user: USER }, { user: USER, spotState: { balances: [] } });
  sdk.push(
    "activeAssetData",
    { user: USER, coin: "BTC" },
    {
      user: USER,
      coin: "BTC",
      leverage: { type: "cross", value: 8 },
      availableToTrade: ["1000", "1000"],
      maxTradeSzs: ["1", "1"],
      markPx: "50000",
    },
  );
}

async function settle(ms = 24): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderTicket(wrapper: (props: { children: ReactNode }) => ReactNode) {
  return renderHook(
    () =>
      useOrderTicket({
        market: btcMarket,
        address: USER,
        maxSlippageBps: 50,
        demand: ACTIVE_MARKET_DATA_DEMAND,
        readOtherChaseActiveCount: readNoOtherChase,
      }),
    { wrapper },
  );
}

const fieldsOf = (ticket: ReturnType<typeof useOrderTicket>) => ticket.display.getSnapshot().fields;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("perps 下单预填闸（SIG-67）", () => {
  it("mids stale 不预填，回 fresh 后补齐", async () => {
    const env = environment();
    seedOrderDraft({ tab: "limit", price: "" }, btcMarket.coin);
    const { result } = renderTicket(env.wrapper);

    act(() => pushMid(env.sdk, "50000"));
    await settle();
    expect(fieldsOf(result.current).price).toBe("50000");
    expect(fieldsOf(result.current).mid).toBe("50000");

    // activeAssetCtx 5s 里 2s 周期，4.8s 未到帧即 stale。
    await settle(5_000);
    expect(fieldsOf(result.current).mid).toBeUndefined();

    // 切走再切回限价：stale 期间不预填。
    act(() => result.current.dispatch({ type: "switchOrderType", orderType: "market" }));
    act(() => result.current.dispatch({ type: "switchOrderType", orderType: "limit" }));
    expect(fieldsOf(result.current).price).toBe("");

    act(() => pushMid(env.sdk, "50000"));
    await settle();
    expect(fieldsOf(result.current).mid).toBe("50000");
    expect(fieldsOf(result.current).price).toBe("50000");
  });

  it("账户摘要非 fresh 时 sizePresetDisabled，fresh 时放行", async () => {
    const env = environment();
    seedOrderDraft({ tab: "limit", price: "" }, btcMarket.coin);
    const { result } = renderTicket(env.wrapper);

    act(() => pushAccount(env.sdk));
    await settle();
    expect(fieldsOf(result.current).sizePresetDisabled).toBe(false);

    // clearinghouseState / spotState / activeAssetData 全停 12s（5s 周期 ⇒ 12s）即非 fresh。
    await settle(12_000);
    expect(fieldsOf(result.current).sizePresetDisabled).toBe(true);

    act(() => pushAccount(env.sdk));
    await settle();
    expect(fieldsOf(result.current).sizePresetDisabled).toBe(false);
  });

  it("账户摘要转 stale 时持仓读状态变「未知」，恢复 fresh 后回到真值（SIG-183）", async () => {
    const env = environment();
    seedOrderDraft({ tab: "limit", price: "" }, btcMarket.coin);
    const { result } = renderTicket(env.wrapper);

    act(() => pushAccount(env.sdk));
    await settle();
    expect(fieldsOf(result.current).positionReadState.status).toBe("loaded");

    await settle(12_000);
    expect(fieldsOf(result.current).positionReadState.status).toBe("unknown");

    act(() => pushAccount(env.sdk));
    await settle();
    expect(fieldsOf(result.current).positionReadState).toMatchObject({
      status: "loaded",
      position: undefined,
    });
  });

  it("盘口 feed 非 fresh 时 bookPrefillDisabled，恢复 online 后放行", async () => {
    const env = environment();
    seedOrderDraft({ tab: "limit", price: "" }, btcMarket.coin);
    const { result } = renderTicket(env.wrapper);

    await settle();
    expect(fieldsOf(result.current).bookPrefillDisabled).toBe(false);

    act(() => env.connection.set("reconnecting"));
    await settle();
    expect(fieldsOf(result.current).bookPrefillDisabled).toBe(true);

    act(() => env.connection.set("online"));
    await settle();
    expect(fieldsOf(result.current).bookPrefillDisabled).toBe(false);
  });

  it("HIP-3：冷启动 HTTP 兜底先于 WS 首帧落地（只查到主 DEX）时，所属 DEX 持仓按未知、不给百分比预填（SIG-50 R6）", async () => {
    const xyzMarket = new PerpMarket({
      coin: "xyz:TSLA",
      assetIndex: 100001,
      perpDex: "xyz",
      szDecimals: 3,
      maxLeverage: 10,
      onlyIsolated: false,
      isDelisted: false,
    });
    const env = environment();
    // 按 DEX 的兜底请求（带 `dex`）回裸 clearinghouse wire，同官方 info 响应形状。
    const baseFetch = globalThis.fetch;
    const dexRequests: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      if (request.type === "clearinghouseState" && typeof request.dex === "string") {
        dexRequests.push(request.dex);
        return Response.json(perpState());
      }
      return baseFetch(input, init);
    });
    seedOrderDraft({ tab: "limit", price: "" }, xyzMarket.coin);
    const { result } = renderHook(
      () =>
        useOrderTicket({
          market: xyzMarket,
          address: USER,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper },
    );

    const pushXyzAccount = () => {
      env.sdk.push(
        "clearinghouseState",
        { user: USER },
        { user: USER, clearinghouseState: perpState() },
      );
      env.sdk.push("spotState", { user: USER }, { user: USER, spotState: { balances: [] } });
      env.sdk.push(
        "activeAssetData",
        { user: USER, coin: xyzMarket.coin },
        {
          user: USER,
          coin: xyzMarket.coin,
          leverage: { type: "cross", value: 5 },
          availableToTrade: ["1000", "1000"],
          maxTradeSzs: ["1", "1"],
          markPx: "400",
        },
      );
    };
    // 账户摘要与逐方向额度都 fresh；allDexsClearinghouseState 已 ack 但首帧未到，冷启动 HTTP 只查了主 DEX。
    act(pushXyzAccount);
    await settle();
    expect(dexRequests).toEqual([""]);
    expect(fieldsOf(result.current).sizePresetDisabled).toBe(true);
    expect(fieldsOf(result.current).position).toBeUndefined();
    expect(fieldsOf(result.current).positionReadState.status).toBe("unknown");

    // WS 首帧到：xyz 的持仓已知，预填放行。
    const summary = {
      accountValue: "1000",
      totalNtlPos: "0",
      totalRawUsd: "1000",
      totalMarginUsed: "0",
    };
    act(() => {
      env.sdk.push(
        "allDexsClearinghouseState",
        { user: USER },
        {
          user: USER,
          clearinghouseStates: [
            ["", perpState()],
            [
              "xyz",
              {
                marginSummary: summary,
                crossMarginSummary: summary,
                crossMaintenanceMarginUsed: "0",
                withdrawable: "1000",
                assetPositions: [],
                time: 1,
              },
            ],
          ],
        },
      );
      pushXyzAccount();
    });
    await settle();
    expect(fieldsOf(result.current).sizePresetDisabled).toBe(false);
    expect(fieldsOf(result.current).positionReadState.status).toBe("loaded");
  });
});
