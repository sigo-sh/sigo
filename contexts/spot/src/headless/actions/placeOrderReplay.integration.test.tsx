// @vitest-environment jsdom
// SIGLA-571：公开 controller + action 真接线，替换 SDK 的 HTTP/WS 与钱包宿主。
import type { ReactNode } from "react";
import { HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
  type AuthSessionSnapshot,
  type SessionWallet,
} from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  asAddress,
  HyperliquidTransport,
  IDLE_MARKET_DATA_DEMAND,
} from "@sigla/shared-kernel";
import {
  createTestPlatformRuntime,
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import {
  SpotChaseRunnerProvider,
  SpotRuntimeProvider,
  useCancelSpotOrderActions,
  useSpotOrderTicket,
  useSpotPlaceOrderAction,
  useSpotUserFills,
  useTerminateSpotTwapActions,
} from "../../index";
import { seedSpotOrderDraft } from "../../testing";

/** 跨市场 Chase seam 进 runtime 依赖：须稳定引用，内联箭头会让每次渲染重建票据。 */
const readNoOtherChase = () => 0;

const address = asAddress("0x1111111111111111111111111111111111111111");
const market = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "PURR/USDC",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
  isCanonical: true,
  isStrict: false,
});
const wallet: SessionWallet = {
  address,
  custody: "local",
  label: "Synthetic wallet",
  getEthereumProvider: async () => ({
    request: async ({ method }) => {
      if (method === "eth_chainId") return "0xa4b1";
      if (method === "eth_signTypedData_v4") return `0x${"1".repeat(64)}${"2".repeat(64)}1b`;
      throw new Error(`Unexpected wallet method ${method}`);
    },
  }),
  switchChain: async () => undefined,
};
const noop = async () => undefined;
const auth: AccountContextValue = {
  state: {
    kind: "Ready",
    masterAddress: address,
    agentAddress: address,
    builderFeeApprovedTenthsOfBp: 5,
  },
  masterWallet: wallet,
  agentWallet: wallet,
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

beforeEach(() => seedSpotOrderDraft({ price: "", sizeInput: "" }, "ETH"));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("公开现货下单回放", () => {
  it.each([
    false,
    true,
    "latest",
    "edit",
    "balance",
    "duplicate",
    "waiting",
    "sell",
    "scale",
    "twap",
    "twapUnknown",
    "rejected",
    "partial",
    "marketSwitch",
    "lostReady",
    "identityRoundTrip",
    "chase",
    "lostAck",
    "cancelDuplicate",
    "terminateDuplicate",
    "hiddenAck",
    "hiddenUnknown",
    "hiddenTwap",
    "hiddenUnmount",
  ] as const)("确认=%s：真实编辑、裁决、提交 writer 与 SDK 请求", async (scenario) => {
    const confirm =
      scenario === "hiddenUnknown"
        ? "lostAck"
        : scenario === "hiddenTwap"
          ? "twapUnknown"
          : scenario;
    const hiddenScenario = typeof scenario === "string" && scenario.startsWith("hidden");
    let releaseAck: () => void = () => undefined;
    const ack = new Promise<void>((resolve) => {
      releaseAck = resolve;
    });
    const requests: unknown[] = [];
    let currentMarket = market;
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (String(input).endsWith("/exchange")) {
        requests.push(body);
        if (hiddenScenario) await ack;
        if (body.action.type === "cancel")
          return Response.json({
            status: "ok",
            response: { type: "cancel", data: { statuses: ["success"] } },
          });
        if (body.action.type === "twapCancel")
          return Response.json({
            status: "ok",
            response: { type: "twapCancel", data: { status: "success" } },
          });
        if (confirm === "twapUnknown" || confirm === "lostAck") throw new TypeError("Lost receipt");
        if (body.action.type === "twapOrder")
          return Response.json({
            status: "ok",
            response: { type: "twapOrder", data: { status: { running: { twapId: 574 } } } },
          });
        return Response.json({
          status: "ok",
          response: {
            type: "order",
            data: {
              statuses: body.action.orders.map((_order: unknown, index: number) =>
                confirm === "rejected" || (confirm === "partial" && index === 1)
                  ? { error: "Rejected fixture" }
                  : { resting: { oid: 571 + index } },
              ),
            },
          },
        });
      }
      if (body.type === "orderStatus")
        return Response.json({
          status: "order",
          order: { status: "open", order: { oid: 574, sz: "1" } },
        });
      if (body.type === "userFills") return Response.json([]);
      if (body.type === "l2Book")
        return Response.json({
          coin: "PURR/USDC",
          time: 1,
          levels: [[{ px: "25", sz: "10", n: 1 }], [{ px: "26", sz: "10", n: 1 }]],
        });
      if (body.type === "spotMetaAndAssetCtxs")
        return Response.json([
          {
            tokens: [
              {
                name: "USDC",
                index: 0,
                szDecimals: 8,
                weiDecimals: 8,
                tokenId: "0x" + "0".repeat(32),
                isCanonical: true,
              },
              {
                name: "PURR",
                index: 1,
                szDecimals: 0,
                weiDecimals: 5,
                tokenId: market.tokenId,
                isCanonical: true,
              },
            ],
            universe: [{ tokens: [1, 0], name: "PURR/USDC", index: 0, isCanonical: true }],
          },
          [{ coin: "PURR/USDC", midPx: "25", markPx: "25", prevDayPx: "24", dayNtlVlm: "100" }],
        ]);
      if (body.type === "spotClearinghouseState")
        return Response.json({
          balances: [
            { coin: "USDC", token: 0, total: "1000", hold: "0", entryNtl: "0" },
            {
              coin: "different-display-name",
              token: 1,
              total: "100",
              hold: "0.1",
              entryNtl: "0",
            },
          ],
        });
      if (body.type === "userAbstraction") return Response.json("disabled");
      throw new Error(`Unexpected info ${body.type}`);
    });
    vi.stubGlobal("fetch", fetch);
    const sdk = new FakeSubscriptionClient();
    const transport = new HyperliquidTransport();
    const query = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const deps = {
      infoClient: new InfoClient({ transport: new HttpTransport() }),
      ...sdk.realtime(transport),
      network: "mainnet" as const,
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
    };
    let authSnapshot: AuthSessionSnapshot = {
      state: auth.state,
      masterWallet: wallet,
      agentWallet: wallet,
      extraAgents: [],
      refreshError: null,
      enable: auth.enable,
      builderFee: auth.builderFee,
    };
    const authListeners = new Set<() => void>();
    const session = {
      getSnapshot: () => authSnapshot,
      subscribe: (listener: () => void) => {
        authListeners.add(listener);
        return () => {
          authListeners.delete(listener);
        };
      },
    };
    const emitAuth = (state: AuthSessionSnapshot["state"]) => {
      authSnapshot = { ...authSnapshot, state };
      for (const listener of authListeners) listener();
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={query}>
        <RuntimeRegistryProvider
          create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
        >
          <AccountSessionProvider value={{ ...auth, session }}>
            <TradingWriteIntentProvider renderExplainer={() => null}>
              <SpotRuntimeProvider deps={deps}>
                {confirm === "chase" ? (
                  <SpotChaseRunnerProvider>{children}</SpotChaseRunnerProvider>
                ) : (
                  children
                )}
              </SpotRuntimeProvider>
            </TradingWriteIntentProvider>
          </AccountSessionProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    );
    let settleWaiting: (value: boolean) => void = () => undefined;
    const confirmation = vi.fn(async () => {
      if (confirm === "waiting")
        return new Promise<boolean>((resolve) => {
          settleWaiting = resolve;
        });
      if (confirm === "latest") {
        vi.stubGlobal(
          "requestAnimationFrame",
          vi.fn(() => 1),
        );
        sdk.push("allMids", {}, { mids: { "PURR/USDC": "30" } });
      }
      if (confirm === "lostReady") {
        emitAuth({
          kind: "NeedsApproval",
          masterAddress: address,
          agentAddress: address,
          missing: ["builderFee"],
        });
        emitAuth(auth.state);
      }
      if (confirm === "identityRoundTrip") {
        emitAuth({
          kind: "Ready",
          masterAddress: asAddress("0x2222222222222222222222222222222222222222"),
          agentAddress: address,
          builderFeeApprovedTenthsOfBp: 5,
        });
        emitAuth(auth.state);
      }
      if (confirm === "edit") result.current.ticket.dispatch({ type: "enterSize", value: "2" });
      if (confirm === "balance")
        sdk.push(
          "spotState",
          { user: address },
          {
            user: address,
            spotState: {
              balances: [{ coin: "USDC", token: 0, total: "1", hold: "0", entryNtl: "0" }],
            },
          },
        );
      if (confirm === "marketSwitch") {
        currentMarket = new SpotMarket({ ...market, wsCoin: "@574", assetIndex: 574 });
        rerender({ displayActive: true });
      }
      return confirm !== false;
    });
    const { result, unmount, rerender } = renderHook(
      ({ displayActive }: { displayActive: boolean }) => {
        const ticket = useSpotOrderTicket({
          demand: displayActive ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND,
          market: currentMarket,
          address,
          maxSlippageBps: 50,
          readOtherChaseActiveCount: readNoOtherChase,
        });
        const action = useSpotPlaceOrderAction({
          ticket,
          side: confirm === "sell" ? "sell" : "buy",
          confirmBeforeOrder: true,
          requestConfirmation: confirmation,
        });
        const secondAction = useSpotPlaceOrderAction({
          ticket,
          side: "sell",
          confirmBeforeOrder: true,
          requestConfirmation: confirmation,
        });
        const cancel = useCancelSpotOrderActions();
        const terminate = useTerminateSpotTwapActions();
        return { ticket, action, secondAction, cancel, terminate };
      },
      { wrapper, initialProps: { displayActive: true } },
    );
    await waitFor(() =>
      expect(result.current.ticket.display.getSnapshot().buy.reason?.code).not.toBe(
        "writerNotReady",
      ),
    );
    await waitFor(() =>
      expect(result.current.ticket.display.getSnapshot().fields.hasAvailableQuote).toBe(true),
    );
    act(() => {
      result.current.ticket.dispatch({ type: "switchOrderType", orderType: "limit" });
      result.current.ticket.dispatch({ type: "enterPrice", value: "25" });
      result.current.ticket.dispatch({ type: "enterSize", value: "1" });
    });
    expect(result.current.ticket.display.getSnapshot().fields).toMatchObject({
      price: "25",
      sizeInput: "1",
    });
    if (confirm === "latest") {
      await act(async () => sdk.push("allMids", {}, { mids: { "PURR/USDC": "25" } }));
      await waitFor(() =>
        expect(result.current.ticket.display.getSnapshot().fields.mid).toBe("25"),
      );
      act(() => {
        result.current.ticket.dispatch({ type: "switchOrderType", orderType: "market" });
        result.current.ticket.dispatch({ type: "enterSize", value: "1" });
      });
    }
    if (confirm === "chase") {
      await waitFor(() =>
        expect(result.current.ticket.display.getSnapshot().fields.bbo).toBeDefined(),
      );
      act(() => {
        result.current.ticket.dispatch({ type: "switchOrderType", orderType: "chase" });
        result.current.ticket.dispatch({ type: "enterSize", value: "1" });
      });
    }
    if (confirm === "scale" || confirm === "partial")
      act(() => {
        result.current.ticket.dispatch({ type: "switchOrderType", orderType: "scale" });
        result.current.ticket.dispatch({
          type: "editScaleLadder",
          patch: {
            scaleStartPrice: "25",
            scaleEndPrice: "26",
            scaleTotalOrders: "2",
            scaleSizeSkew: "1",
          },
        });
        result.current.ticket.dispatch({ type: "enterSize", value: "2" });
      });
    if (confirm === "twap" || confirm === "twapUnknown") {
      await act(async () => sdk.push("allMids", {}, { mids: { "PURR/USDC": "25" } }));
      await waitFor(() =>
        expect(result.current.ticket.display.getSnapshot().fields.mid).toBe("25"),
      );
      act(() => {
        result.current.ticket.dispatch({ type: "switchOrderType", orderType: "twap" });
        result.current.ticket.dispatch({
          type: "editTwapSchedule",
          patch: { twapRunningHours: "0", twapRunningMinutes: "5" },
        });
        result.current.ticket.dispatch({ type: "enterSize", value: "11" });
      });
    }
    expect(result.current.action.disabled).toBe(false);
    if (confirm === "cancelDuplicate" || confirm === "terminateDuplicate") {
      await act(async () => {
        const factory = () =>
          confirm === "cancelDuplicate"
            ? result.current.cancel({ market, oid: 574 })
            : result.current.terminate({ market, twapId: 574 });
        const first = factory().run();
        expect(await factory().run()).toEqual({ ran: false });
        await first;
      });
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({
        action: { type: confirm === "cancelDuplicate" ? "cancel" : "twapCancel" },
      });
      unmount();
      query.clear();
      return;
    }
    if (confirm === "waiting") {
      let first: ReturnType<typeof result.current.action.run>;
      act(() => {
        first = result.current.action.run();
      });
      expect(result.current.action.isPending).toBe(true);
      expect(result.current.action.disabled).toBe(true);
      expect(result.current.secondAction.isPending).toBe(true);
      expect(requests).toHaveLength(0);
      await act(async () => {
        settleWaiting(true);
        await first;
      });
      expect(result.current.action.isPending).toBe(false);
      expect(requests).toHaveLength(1);
      unmount();
      query.clear();
      return;
    }
    if (hiddenScenario) {
      const ticket = result.current.ticket;
      const pending = result.current.action.run();
      await waitFor(() => expect(requests).toHaveLength(1));
      rerender({ displayActive: false });
      const frozen = ticket.display.getSnapshot();
      if (scenario === "hiddenUnmount") unmount();
      await act(async () => {
        await Promise.resolve();
      });
      expect(sdk.activeKeys()).toContain(`spotState:${address}`);
      expect(sdk.activeKeys()).toContain("allMids");
      await act(async () => {
        releaseAck();
        expect(await pending).toMatchObject({ ran: true });
      });
      expect(ticket.display.getSnapshot()).toBe(frozen);
      expect(requests).toHaveLength(1);
      const queries = fetch.mock.calls
        .map(([, init]) => JSON.parse(String(init?.body)))
        .filter((request) => request.type === "orderStatus");
      if (scenario === "hiddenUnknown") {
        const request = requests[0] as { action: { orders: Array<{ c: string }> } };
        expect(queries).toEqual([
          { type: "orderStatus", user: address, oid: request.action.orders[0]!.c },
        ]);
      }
      if (scenario === "hiddenTwap") expect(queries).toEqual([]);
      if (scenario !== "hiddenUnmount") {
        rerender({ displayActive: true });
        await waitFor(() => expect(ticket.display.getSnapshot().isSubmitting).toBe(false));
        expect(ticket.display.getSnapshot().fields.sizeInput).toBe(
          scenario === "hiddenTwap" ? "11" : "",
        );
        unmount();
      }
      await waitFor(() => expect(sdk.activeKeys()).toEqual([]));
      query.clear();
      return;
    }
    let ran: Awaited<ReturnType<typeof result.current.action.run>> | undefined;
    await act(async () => {
      const first = result.current.action.run();
      if (confirm === "duplicate") {
        expect(await result.current.action.run()).toEqual({ ran: false });
        expect(await result.current.secondAction.run()).toEqual({ ran: false });
      }
      ran = await first;
    });
    expect(confirmation).toHaveBeenCalledTimes(1);
    const submitted =
      confirm !== false &&
      !["edit", "balance", "marketSwitch", "lostReady", "identityRoundTrip"].includes(
        String(confirm),
      );
    expect(requests).toHaveLength(submitted ? 1 : 0);
    // 提交结果由内核分类成回执（ADR-0187）：壳拿到的就是这张回执，不再自判。
    if (submitted)
      expect(ran).toMatchObject({
        ran: true,
        result: {
          chase: { status: "accepted", code: "spot.chasePlaced" },
          twap: { status: "accepted", code: "spot.twapStarted" },
          twapUnknown: { status: "unknown", code: "spot.twapUnknown" },
          scale: { status: "accepted", code: "spot.scalePlaced" },
          partial: { status: "accepted", code: "spot.scalePartial" },
          rejected: { status: "rejected", code: "spot.error" },
        }[String(confirm)] ?? { status: "accepted", code: "spot.resting" },
      });
    if (submitted && confirm !== "twap" && confirm !== "twapUnknown")
      expect(requests[0]).toMatchObject({
        action: {
          type: "order",
          orders: expect.arrayContaining([
            {
              a: 10000,
              b: confirm !== "sell",
              p: confirm === "latest" ? "30.15" : confirm === "chase" ? "25.001" : "25",
              s: "1",
              r: false,
              c: expect.any(String),
              t: expect.any(Object),
            },
          ]),
        },
      });
    const authorityQueries = fetch.mock.calls
      .map(([, init]) => JSON.parse(String(init?.body)) as { type?: string; oid?: string })
      .filter((body) => body.type === "orderStatus");
    if (confirm === "lostAck") {
      const request = requests[0] as { action: { orders: Array<{ c: string }> } };
      expect(authorityQueries).toEqual([
        { type: "orderStatus", user: address, oid: request.action.orders[0]!.c },
      ]);
    }
    if (confirm === "twapUnknown") expect(authorityQueries).toEqual([]);
    if (confirm === "edit")
      expect(result.current.ticket.display.getSnapshot().fields.sizeInput).toBe("2");
    if (confirm === "twapUnknown" || confirm === "rejected")
      expect(result.current.ticket.display.getSnapshot().fields.sizeInput).not.toBe("");
    if (submitted && confirm !== "twapUnknown" && confirm !== "rejected")
      expect(result.current.ticket.display.getSnapshot().fields.sizeInput).toBe("");
    unmount();
    await act(async () => undefined);
    expect(sdk.activeKeys()).toEqual([]);
    query.clear();
  });
});

it("公开成交读流程：快照、稀疏增量去重、生命周期恢复快照与 domain 派生", async () => {
  const intervals = vi.spyOn(globalThis, "setInterval");
  const clear = vi.spyOn(globalThis, "clearInterval");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.type === "userFills") return Response.json([]);
      throw new Error(`Unexpected info ${body.type}`);
    }),
  );
  const sdk = new FakeSubscriptionClient();
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const deps = {
    infoClient: new InfoClient({ transport: new HttpTransport() }),
    ...sdk.realtime(),
    network: "mainnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={query}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
      >
        <SpotRuntimeProvider deps={deps}>{children}</SpotRuntimeProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const { result, rerender, unmount } = renderHook(
    ({ connected }) => useSpotUserFills(connected ? address : undefined, ACTIVE_MARKET_DATA_DEMAND),
    { wrapper, initialProps: { connected: true } },
  );
  await waitFor(() => expect(sdk.activeKeys()).toContain(`userFills:${address}`));
  await act(async () => undefined);
  const fill = {
    coin: "@1035",
    px: "25",
    sz: "2",
    side: "B",
    time: 1788900000020,
    startPosition: "0",
    dir: "Buy",
    closedPnl: "0",
    hash: "0x" + "0".repeat(64),
    oid: 571,
    tid: 571,
    crossed: false,
    fee: "0.1",
    feeToken: "USDC",
  };
  const emit = async (fills: ReadonlyArray<typeof fill>, isSnapshot: boolean) => {
    await act(async () =>
      sdk.push("userFills", { user: address }, { user: address, fills, isSnapshot }),
    );
  };
  await emit([fill, { ...fill, coin: "BTC", tid: 999 }], true);
  await waitFor(() => expect(result.current.data).toHaveLength(1));
  expect(result.current.data?.[0]?.tradeValue.toFixed()).toBe("50");
  expect(result.current.data?.[0]?.side).toBe("buy");
  const next = { ...fill, tid: 572, oid: 572, time: 1788900000030 };
  await emit([next], false);
  await emit([next], false);
  await waitFor(() => expect(result.current.data?.map((item) => item.tid)).toEqual([572, 571]));
  // 生命周期来源暂停，真实 transport 释放，再恢复订阅；不直接操作 query cache 或 merge 函数。
  rerender({ connected: false });
  await waitFor(() => expect(sdk.activeKeys()).toEqual([]));
  rerender({ connected: true });
  await waitFor(() => expect(sdk.activeKeys()).toContain(`userFills:${address}`));
  await act(async () => undefined);
  const recovered = { ...next, tid: 573, oid: 573, time: 1788900000040 };
  expect(sdk.opened.filter((key) => key === `userFills:${address}`)).toHaveLength(2);
  // 恢复快照与已缓存成交并集合并（成交不可变；快照只带最近 N 笔，替换会截掉历史）。
  await emit([recovered], true);
  await waitFor(() =>
    expect(result.current.data?.map((item) => item.tid)).toEqual([573, 572, 571]),
  );
  await emit([recovered], false);
  await waitFor(() => expect(result.current.data).toHaveLength(3));
  expect(result.current.data?.[0]?.tradeValue.toFixed()).toBe("50");
  unmount();
  await act(async () => undefined);
  expect(sdk.activeKeys()).toEqual([]);
  query.clear();
  expect(clear.mock.calls.map(([timer]) => timer)).toEqual(
    expect.arrayContaining(intervals.mock.results.map((result) => result.value)),
  );
});

it("成交历史：REST 打底全量历史，WS 快照（只带最近 N 笔）并集合并、不覆盖历史", async () => {
  const historical = {
    coin: "PURR/USDC",
    px: "4.8",
    sz: "40",
    side: "B",
    time: 1789000000000,
    startPosition: "0",
    dir: "Buy",
    closedPnl: "0",
    hash: "0x" + "1".repeat(64),
    oid: 801,
    tid: 801,
    crossed: true,
    fee: "0.1",
    feeToken: "PURR",
  };
  const recent = { ...historical, oid: 802, tid: 802, time: 1789900000000 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.type === "userFills") return Response.json([historical]);
      throw new Error(`Unexpected info ${body.type}`);
    }),
  );
  const sdk = new FakeSubscriptionClient();
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const deps = {
    infoClient: new InfoClient({ transport: new HttpTransport() }),
    ...sdk.realtime(),
    network: "mainnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={query}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
      >
        <SpotRuntimeProvider deps={deps}>{children}</SpotRuntimeProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const { result, unmount } = renderHook(
    () => useSpotUserFills(address, ACTIVE_MARKET_DATA_DEMAND),
    { wrapper },
  );

  // WS 快照 depth 未文档化（testnet 实测只带最近 30 笔），历史成交只能靠 REST userFills 拿。
  await waitFor(() => expect(result.current.data.map((item) => item.tid)).toEqual([801]));
  await act(async () =>
    sdk.push("userFills", { user: address }, { user: address, fills: [recent], isSnapshot: true }),
  );
  await waitFor(() => expect(result.current.data.map((item) => item.tid)).toEqual([802, 801]));

  unmount();
  query.clear();
});
