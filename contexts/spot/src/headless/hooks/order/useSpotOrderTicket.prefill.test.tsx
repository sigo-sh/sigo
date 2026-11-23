// @vitest-environment jsdom
/**
 * 现货下单预填闸（SIG-67，ADR-0324 决定 7）。
 *
 * 真 transport + 真 feed + 真 hook，替身只在 SDK（`FakeSubscriptionClient`）与 HTTP（fetch 桩）。
 * - allMids / spotState / l2Book 任一非 `fresh` 时 controller 不给预填；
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

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import { SpotRuntimeProvider } from "../../../index";
import { seedSpotOrderDraft } from "../../../testing";
import { useSpotOrderTicket } from "./useSpotOrderTicket";

const USER = asAddress("0x1111111111111111111111111111111111111111");
const readNoOtherChase = () => 0;

const hypeMarket = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 150,
  wsCoin: "@150",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000002",
  isCanonical: false,
  isStrict: false,
});

const noop = async () => undefined;
const auth: AccountContextValue = {
  state: { kind: "SignedOut" },
  masterWallet: null,
  agentWallet: null,
  refreshError: null,
  enable: { pending: false, step: null, phase: null, error: null },
  builderFee: { pending: false, error: null },
  logout: noop,
  canClearLocalAgent: false,
  disconnectAndClearLocalAgent: noop,
  refresh: noop,
  invalidateAgent: noop,
  enableTrading: async () => true,
  cancelEnableTrading: () => undefined,
  approveBuilderFee: noop,
  revokeBuilderFee: noop,
  nextMasterNonce: () => 1788900000000,
  connect: () => undefined,
};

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
    if (request.type === "spotClearinghouseState") return Response.json({ balances: [] });
    if (request.type === "userFees")
      return Response.json({ userCrossRate: "0.00045", userAddRate: "0.00015" });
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
          <SpotRuntimeProvider deps={deps}>{children}</SpotRuntimeProvider>
        </AccountSessionProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  return { wrapper, sdk, connection };
}

function pushMid(sdk: FakeSubscriptionClient, mid: string): void {
  sdk.push("allMids", {}, { mids: { "@150": mid } });
}

function pushAccount(sdk: FakeSubscriptionClient): void {
  sdk.push(
    "spotState",
    { user: USER },
    {
      user: USER,
      spotState: {
        balances: [
          {
            coin: "USDC",
            token: 0,
            total: "1000",
            hold: "0",
            entryNtl: "0",
          },
          {
            coin: "HYPE",
            token: 150,
            total: "10",
            hold: "0",
            entryNtl: "0",
          },
        ],
      },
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
      useSpotOrderTicket({
        market: hypeMarket,
        address: USER,
        maxSlippageBps: 50,
        demand: ACTIVE_MARKET_DATA_DEMAND,
        readOtherChaseActiveCount: readNoOtherChase,
      }),
    { wrapper },
  );
}

const fieldsOf = (ticket: ReturnType<typeof useSpotOrderTicket>) =>
  ticket.display.getSnapshot().fields;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("spot 下单预填闸（SIG-67）", () => {
  it("mids stale 不预填，回 fresh 后补齐", async () => {
    const env = environment();
    seedSpotOrderDraft({ orderType: "limit", price: "" }, hypeMarket.wsCoin);
    const { result } = renderTicket(env.wrapper);

    act(() => pushMid(env.sdk, "38.5"));
    await settle();
    expect(fieldsOf(result.current).price).toBe("38.5");
    expect(fieldsOf(result.current).mid).toBe("38.5");

    // allMids 5s 周期，12s 未到帧即 stale。
    await settle(12_000);
    expect(fieldsOf(result.current).mid).toBeUndefined();

    // 切走再切回限价：stale 期间不预填。
    act(() => result.current.dispatch({ type: "switchOrderType", orderType: "market" }));
    act(() => result.current.dispatch({ type: "switchOrderType", orderType: "limit" }));
    expect(fieldsOf(result.current).price).toBe("");

    act(() => pushMid(env.sdk, "38.5"));
    await settle();
    expect(fieldsOf(result.current).mid).toBe("38.5");
    expect(fieldsOf(result.current).price).toBe("38.5");
  });

  it("spot 余额非 fresh 时 sizePresetDisabled，fresh 时放行", async () => {
    const env = environment();
    seedSpotOrderDraft({ orderType: "limit", price: "" }, hypeMarket.wsCoin);
    const { result } = renderTicket(env.wrapper);

    act(() => pushAccount(env.sdk));
    await settle();
    expect(fieldsOf(result.current).sizePresetDisabled).toBe(false);

    // spotState 5s 周期，12s 未到帧即非 fresh。
    await settle(12_000);
    expect(fieldsOf(result.current).sizePresetDisabled).toBe(true);

    act(() => pushAccount(env.sdk));
    await settle();
    expect(fieldsOf(result.current).sizePresetDisabled).toBe(false);
  });

  it("盘口 feed 非 fresh 时 bookPrefillDisabled，恢复 online 后放行", async () => {
    const env = environment();
    seedSpotOrderDraft({ orderType: "limit", price: "" }, hypeMarket.wsCoin);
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
});
