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

import {
  ChaseRunnerProvider,
  PerpsRuntimeProvider,
  useCancelOrderActions,
  useOrderTicket,
  usePlaceOrderAction,
  useUserFills,
} from "../../index";
import { PerpMarket, seedOrderDraft } from "../../testing";

/** 跨市场 Chase seam 进 runtime 依赖：须稳定引用，内联箭头会让每次渲染重建票据。 */
const readNoOtherChase = () => 0;

const address = asAddress("0x1111111111111111111111111111111111111111");
const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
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

beforeEach(() => seedOrderDraft({ price: "", sizeInput: "" }, "ETH"));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("公开永续下单回放", () => {
  it.each([
    {
      confirm: true,
      lostAck: false,
      duplicate: false,
      change: "cancelNoQuote",
      orderType: undefined,
    },
    {
      confirm: true,
      lostAck: false,
      duplicate: false,
      change: "limitNoQuote",
      orderType: undefined,
    },
    {
      confirm: true,
      lostAck: false,
      duplicate: false,
      change: "marketNoQuote",
      orderType: undefined,
    },
    { confirm: false, lostAck: false, duplicate: false, change: "none", orderType: undefined },
    { confirm: true, lostAck: false, duplicate: false, change: "none", orderType: undefined },
    { confirm: true, lostAck: false, duplicate: true, change: "none", orderType: undefined },
    {
      confirm: true,
      lostAck: false,
      duplicate: true,
      change: "holdConfirmation",
      orderType: undefined,
    },
    { confirm: true, lostAck: false, duplicate: false, change: "market", orderType: undefined },
    { confirm: true, lostAck: false, duplicate: false, change: "edit", orderType: undefined },
    { confirm: true, lostAck: false, duplicate: false, change: "lostReady", orderType: undefined },
    {
      confirm: true,
      lostAck: false,
      duplicate: false,
      change: "identityRoundTrip",
      orderType: undefined,
    },
    {
      confirm: true,
      lostAck: false,
      duplicate: false,
      change: "identityBeforeRun",
      orderType: undefined,
    },
    {
      confirm: true,
      lostAck: false,
      duplicate: false,
      change: "identityAfterSend",
      orderType: undefined,
    },
    { confirm: true, lostAck: false, duplicate: false, change: "capacity", orderType: undefined },
    { confirm: true, lostAck: false, duplicate: false, change: "account", orderType: undefined },
    { confirm: true, lostAck: true, duplicate: false, change: "none", orderType: undefined },
    ...(
      [
        "stopLimit",
        "stopMarket",
        "takeLimit",
        "takeMarket",
        "scale",
        "twap",
        "trailingStop",
        "chase",
      ] as const
    ).map((orderType) => ({
      confirm: true,
      lostAck: false,
      duplicate: false,
      change: "none",
      orderType,
    })),
    { confirm: true, lostAck: true, duplicate: false, change: "none", orderType: "twap" as const },
    {
      confirm: true,
      lostAck: false,
      duplicate: false,
      change: "hiddenAfterSend",
      orderType: undefined,
    },
    {
      confirm: true,
      lostAck: true,
      duplicate: false,
      change: "hiddenAfterSend",
      orderType: undefined,
    },
    {
      confirm: true,
      lostAck: true,
      duplicate: false,
      change: "hiddenAfterSend",
      orderType: "twap" as const,
    },
    {
      confirm: true,
      lostAck: false,
      duplicate: false,
      change: "unmountAfterSend",
      orderType: undefined,
    },
  ])(
    "确认=$confirm 丢回执=$lostAck 连点=$duplicate 变化=$change：真实编辑、裁决、提交与恢复",
    async ({ confirm, lostAck, duplicate, change, orderType }) => {
      const needsAccount =
        change === "capacity" ||
        change === "account" ||
        change === "hiddenAfterSend" ||
        change === "unmountAfterSend";
      const accountFrame = (value: string) => ({
        marginSummary: {
          accountValue: value,
          totalMarginUsed: "0",
          totalNtlPos: "0",
          totalRawUsd: value,
        },
        crossMarginSummary: {
          accountValue: value,
          totalMarginUsed: "0",
          totalNtlPos: "0",
          totalRawUsd: value,
        },
        crossMaintenanceMarginUsed: "0",
        withdrawable: value,
        assetPositions: [],
        time: 1,
      });
      let releaseAck: () => void = () => undefined;
      const ack = new Promise<void>((resolve) => {
        releaseAck = resolve;
      });
      let releaseConfirmation: () => void = () => undefined;
      const confirmed = new Promise<void>((resolve) => {
        releaseConfirmation = resolve;
      });
      const requests: unknown[] = [];
      const statusQueries: unknown[] = [];
      const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        if (String(input).endsWith("/exchange")) {
          requests.push(body);
          if (["identityAfterSend", "hiddenAfterSend", "unmountAfterSend"].includes(change))
            await ack;
          if (lostAck) throw new TypeError("Synthetic connection lost after exchange receipt");
          if (body.action.type === "cancel")
            return Response.json({
              status: "ok",
              response: { type: "cancel", data: { statuses: ["success"] } },
            });
          if (body.action.type === "twapOrder")
            return Response.json({
              status: "ok",
              response: { type: "twapOrder", data: { status: { running: { twapId: 573 } } } },
            });
          if (body.action.type === "trailingStop")
            return Response.json({
              status: "ok",
              response: { type: "trailingStop", data: { oid: 573 } },
            });
          return Response.json({
            status: "ok",
            response: {
              type: "order",
              data: { statuses: body.action.orders.map(() => ({ resting: { oid: 571 } })) },
            },
          });
        }
        if (body.type === "orderStatus") {
          statusQueries.push(body.oid);
          return Response.json({ status: "order", order: { status: "open", order: { oid: 571 } } });
        }
        if (body.type === "l2Book")
          return Response.json({ coin: "BTC", time: 1, levels: [[], []] });
        if (body.type === "clearinghouseState")
          return Response.json({
            ...accountFrame("10000"),
            assetPositions:
              change === "account"
                ? [
                    {
                      position: {
                        coin: "BTC",
                        szi: "-0.02",
                        entryPx: "58630",
                        leverage: { value: 10, type: "cross" },
                        unrealizedPnl: "0",
                      },
                    },
                  ]
                : [],
          });
        if (body.type === "spotClearinghouseState") return Response.json({ balances: [] });
        if (["userFills", "userFunding", "frontendOpenOrders"].includes(body.type))
          return Response.json([]);
        if (body.type === "userAbstraction") return Response.json("disabled");
        if (body.type === "userFees")
          return Response.json({
            dailyUserVlm: [],
            userCrossRate: "0.00045",
            userAddRate: "0.00015",
          });
        if (body.type === "perpDexs") return Response.json([null]);
        if (body.type === "allPerpMetas")
          return Response.json([
            { universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }], collateralToken: 0 },
          ]);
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
      const platform = createTestPlatformRuntime();
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={query}>
          <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
            <AccountSessionProvider value={{ ...auth, session }}>
              <TradingWriteIntentProvider renderExplainer={() => null}>
                <PerpsRuntimeProvider deps={deps}>
                  {orderType === "chase" ? (
                    <ChaseRunnerProvider>{children}</ChaseRunnerProvider>
                  ) : (
                    children
                  )}
                </PerpsRuntimeProvider>
              </TradingWriteIntentProvider>
            </AccountSessionProvider>
          </RuntimeRegistryProvider>
        </QueryClientProvider>
      );
      const confirmation = vi.fn(async () => {
        expect(result.current.ticket.display.getSnapshot().isSubmitting).toBe(false);
        if (change === "holdConfirmation") await confirmed;
        if (change === "capacity") {
          vi.stubGlobal(
            "requestAnimationFrame",
            vi.fn(() => 573),
          );
          sdk.push(
            "activeAssetData",
            { user: address, coin: "BTC" },
            {
              user: address,
              coin: "BTC",
              availableToTrade: ["1", "1"],
              maxTradeSzs: ["0.00001", "0.00001"],
              markPx: "58630",
              leverage: { type: "isolated", value: 1 },
            },
          );
        }
        if (change === "account")
          sdk.push(
            "clearinghouseState",
            { user: address },
            { user: address, clearinghouseState: accountFrame("0") },
          );
        if (change === "lostReady") {
          emitAuth({
            kind: "NeedsApproval",
            masterAddress: address,
            agentAddress: address,
            missing: ["builderFee"],
          });
          emitAuth(auth.state);
        }
        if (change === "identityRoundTrip") {
          emitAuth({
            kind: "Ready",
            masterAddress: asAddress("0x2222222222222222222222222222222222222222"),
            agentAddress: address,
            builderFeeApprovedTenthsOfBp: 5,
          });
          emitAuth(auth.state);
        }
        if (change === "edit")
          result.current.ticket.dispatch({ type: "enterPrice", value: "57000" });
        if (change === "market") {
          vi.stubGlobal(
            "requestAnimationFrame",
            vi.fn(() => 573),
          );
          sdk.push(
            "activeAssetCtx",
            { coin: "BTC" },
            {
              coin: "BTC",
              ctx: {
                midPx: "60000",
                markPx: "60000",
                funding: "0",
                openInterest: "1",
                prevDayPx: "58600",
                dayNtlVlm: "1",
                oraclePx: "60000",
              },
            },
          );
        }
        return confirm;
      });
      const { result, unmount, rerender } = renderHook(
        ({ displayActive }) => {
          const ticket = useOrderTicket({
            demand: displayActive ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND,
            market,
            address: needsAccount ? address : undefined,
            maxSlippageBps: 50,
            readOtherChaseActiveCount: readNoOtherChase,
          });
          const action = usePlaceOrderAction({
            ticket,
            side: "buy",
            confirmBeforeOrder: true,
            requestConfirmation: confirmation,
          });
          const cancel = useCancelOrderActions();
          const sell = usePlaceOrderAction({
            ticket,
            side: "sell",
            confirmBeforeOrder: true,
            requestConfirmation: confirmation,
          });
          return {
            ticket,
            sell,
            action: change === "cancelNoQuote" ? cancel({ market, oid: 573 }) : action,
          };
        },
        { wrapper, initialProps: { displayActive: true } },
      );
      if (!change.endsWith("NoQuote"))
        await act(async () => {
          sdk.push(
            "activeAssetCtx",
            { coin: "BTC" },
            {
              coin: "BTC",
              ctx: {
                midPx: "58630",
                markPx: "58630",
                funding: "0",
                openInterest: "1",
                prevDayPx: "58600",
                dayNtlVlm: "1",
                oraclePx: "58630",
              },
            },
          );
        });
      await waitFor(() =>
        expect(result.current.ticket.display.getSnapshot().fields.price).toBe(
          change.endsWith("NoQuote") ? "" : "58630",
        ),
      );
      // 无行情用例没有等待首个 rAF；先让钱包 provider 的异步初始化完成。
      await act(async () => undefined);
      act(() => {
        result.current.ticket.dispatch({ type: "switchOrderType", orderType: "limit" });
        result.current.ticket.dispatch({ type: "enterPrice", value: "58000" });
        result.current.ticket.dispatch({ type: "enterSize", value: "0.01" });
      });
      expect(result.current.ticket.display.getSnapshot().fields).toMatchObject({
        price: "58000",
        sizeInput: "0.01",
      });
      if (change === "market" || change === "marketNoQuote")
        act(() => result.current.ticket.dispatch({ type: "switchOrderType", orderType: "market" }));
      if (orderType)
        act(() => {
          result.current.ticket.dispatch({ type: "switchOrderType", orderType });
          if (orderType.startsWith("stop"))
            result.current.ticket.dispatch({ type: "enterTriggerPrice", value: "60000" });
          if (orderType.startsWith("take"))
            result.current.ticket.dispatch({ type: "enterTriggerPrice", value: "57000" });
          if (orderType === "scale")
            result.current.ticket.dispatch({
              type: "editScaleLadder",
              patch: { scaleStartPrice: "58000", scaleEndPrice: "57000", scaleTotalOrders: "2" },
            });
          if (orderType === "chase")
            sdk.push(
              "bbo",
              { coin: "BTC" },
              {
                coin: "BTC",
                time: 1,
                bbo: [
                  { px: "58629", sz: "1", n: 1 },
                  { px: "58631", sz: "1", n: 1 },
                ],
              },
            );
          if (orderType === "trailingStop")
            result.current.ticket.dispatch({
              type: "editTrailingStop",
              patch: { trailingRetracement: "1" },
            });
        });
      if (change === "account")
        act(() => result.current.ticket.dispatch({ type: "toggleReduceOnly", enabled: true }));
      const shouldSubmit =
        confirm &&
        ![
          "edit",
          "lostReady",
          "identityRoundTrip",
          "identityBeforeRun",
          "capacity",
          "account",
          "marketNoQuote",
        ].includes(change);
      const unknownTwap = lostAck && orderType === "twap";
      if (change !== "marketNoQuote") expect(result.current.action.disabled).toBe(false);
      if (change === "holdConfirmation") {
        let pending: ReturnType<typeof result.current.action.run>;
        await act(async () => {
          pending = result.current.action.run();
        });
        expect(confirmation).toHaveBeenCalledTimes(1);
        expect(result.current.action.isPending).toBe(true);
        expect(result.current.ticket.display.getSnapshot().isSubmitting).toBe(false);
        expect(requests).toHaveLength(0);
        await act(async () => {
          expect(await result.current.action.run()).toEqual({ ran: false });
          expect(await result.current.sell.run()).toEqual({ ran: false });
          releaseConfirmation();
          expect(await pending).toMatchObject({ ran: true, result: { status: "accepted" } });
        });
      } else if (change === "hiddenAfterSend" || change === "unmountAfterSend") {
        const ticket = result.current.ticket;
        const pending = result.current.action.run();
        await waitFor(() => expect(requests).toHaveLength(1));
        rerender({ displayActive: false });
        const hidden = ticket.display.getSnapshot();
        if (change === "unmountAfterSend") unmount();
        await act(async () => {
          await Promise.resolve();
        });
        expect(sdk.activeKeys()).toContain(`clearinghouseState:${address}`);
        expect(sdk.activeKeys()).toContain("activeAssetCtx:BTC");
        const displayFrames = vi.fn(() => 578);
        vi.stubGlobal("requestAnimationFrame", displayFrames);
        sdk.push(
          "activeAssetCtx",
          { coin: "BTC" },
          {
            coin: "BTC",
            ctx: {
              midPx: "61000",
              markPx: "61000",
              funding: "0",
              openInterest: "1",
              prevDayPx: "60000",
              dayNtlVlm: "1",
              oraclePx: "61000",
            },
          },
        );
        const hiddenFrameCount = displayFrames.mock.calls.length;
        await act(async () => {
          releaseAck();
          expect(await pending).toMatchObject({
            ran: true,
            result: { status: unknownTwap ? "unknown" : "accepted" },
          });
        });
        expect(hiddenFrameCount).toBe(0);
        vi.unstubAllGlobals();
        expect(ticket.display.getSnapshot()).toBe(hidden);
        if (change === "hiddenAfterSend") {
          rerender({ displayActive: true });
          await waitFor(() => expect(ticket.display.getSnapshot().isSubmitting).toBe(false));
          expect(result.current.ticket).toBe(ticket);
        } else await waitFor(() => expect(sdk.activeKeys()).toEqual([]));
      } else if (change === "identityAfterSend") {
        const pending = result.current.action.run();
        await waitFor(() => expect(requests).toHaveLength(1));
        await act(async () => {
          // 同一 master 下 agent 轮换再回来：交易账户不变，只推会话代次。
          emitAuth({
            kind: "Ready",
            masterAddress: address,
            agentAddress: asAddress("0x2222222222222222222222222222222222222222"),
            builderFeeApprovedTenthsOfBp: 5,
          });
          emitAuth(auth.state);
        });
        // 只换会话代次、交易账户（`address`）未变：草稿留着，在飞提交的 status 不沿用（SIGLA-1120）。
        expect(result.current.ticket.display.getSnapshot().fields.sizeInput).toBe("0.01");
        expect(result.current.ticket.display.getSnapshot().isSubmitting).toBe(false);
        await act(async () => {
          releaseAck();
          expect(await pending).toMatchObject({ ran: true, result: { status: "accepted" } });
        });
        expect(result.current.ticket.display.getSnapshot().isSubmitting).toBe(false);
        expect(result.current.ticket.display.getSnapshot().submissionPhase).toBeNull();
      } else
        await act(async () => {
          const saved = result.current;
          if (change === "identityBeforeRun") {
            emitAuth({
              kind: "Ready",
              masterAddress: address,
              agentAddress: asAddress("0x2222222222222222222222222222222222222222"),
              builderFeeApprovedTenthsOfBp: 5,
            });
            emitAuth(auth.state);
            saved.ticket.dispatch({ type: "enterPrice", value: "1234" });
            expect(saved.ticket.runtime).toBeDefined();
          }
          const first = saved.action.run();
          if (duplicate) {
            expect(await result.current.action.run()).toEqual({ ran: false });
            expect(await result.current.sell.run()).toEqual({ ran: false });
          }
          const outcome = await first;
          if (change === "cancelNoQuote") expect(outcome).toMatchObject({ ran: true });
          else if (shouldSubmit)
            expect(outcome).toMatchObject({
              ran: true,
              result: { status: unknownTwap ? "unknown" : "accepted" },
            });
        });
      // 代次往返让旧句柄失效（编辑与提交都不落），草稿随同一交易账户保留（SIGLA-1120）。
      if (change === "identityBeforeRun")
        expect(result.current.ticket.display.getSnapshot().fields).toMatchObject({
          price: "58000",
          sizeInput: "0.01",
        });
      expect(confirmation).toHaveBeenCalledTimes(
        ["identityBeforeRun", "cancelNoQuote", "marketNoQuote"].includes(change) ? 0 : 1,
      );
      expect(requests).toHaveLength(shouldSubmit ? 1 : 0);
      if (change === "cancelNoQuote")
        expect(requests[0]).toMatchObject({
          action: { type: "cancel", cancels: [{ a: 0, o: 573 }] },
        });
      if (shouldSubmit && !orderType && change !== "cancelNoQuote")
        expect(requests[0]).toMatchObject({
          action: {
            type: "order",
            orders: [
              { a: 0, b: true, p: change === "market" ? "60300" : "58000", s: "0.01", r: false },
            ],
          },
        });
      if (shouldSubmit && orderType)
        expect(requests[0]).toMatchObject({
          action: {
            type:
              orderType === "twap"
                ? "twapOrder"
                : orderType === "trailingStop"
                  ? "trailingStop"
                  : "order",
          },
        });
      if (unknownTwap) expect(statusQueries).toEqual([]);
      if (lostAck && !unknownTwap) {
        expect(statusQueries).toHaveLength(1);
        expect(requests[0]).toMatchObject({ action: { orders: [{ c: statusQueries[0] }] } });
        expect(statusQueries[0]).toMatch(/^0x[0-9a-f]{32}$/);
      }
      unmount();
      await act(async () => undefined);
      expect(sdk.activeKeys()).toEqual([]);
      query.clear();
    },
  );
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
      <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
    </QueryClientProvider>
  );
  const { result, rerender, unmount } = renderHook(
    ({ connected }) => useUserFills(connected ? address : undefined, ACTIVE_MARKET_DATA_DEMAND),
    { wrapper, initialProps: { connected: true } },
  );
  await waitFor(() => expect(sdk.activeKeys()).toContain(`userFills:${address}`));
  await act(async () => undefined);
  const fill = {
    coin: "BTC",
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
  await emit([fill, { ...fill, coin: "@1035", tid: 999 }], true);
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
  await emit([recovered], true);
  await waitFor(() => expect(result.current.data?.map((item) => item.tid)).toEqual([573]));
  await emit([recovered], false);
  await waitFor(() => expect(result.current.data).toHaveLength(1));
  expect(result.current.data?.[0]?.tradeValue.toFixed()).toBe("50");
  unmount();
  await act(async () => undefined);
  expect(sdk.activeKeys()).toEqual([]);
  query.clear();
  expect(clear.mock.calls.map(([timer]) => timer)).toEqual(
    expect.arrayContaining(intervals.mock.results.map((result) => result.value)),
  );
});
