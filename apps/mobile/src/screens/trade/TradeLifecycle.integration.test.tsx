import {
  act,
  createElement,
  createRef,
  useImperativeHandle,
  type ReactNode,
  type Ref,
} from "react";
import { AppState } from "react-native";
// 测试导航壳直接取 `@react-navigation/core`：expo-router 58 的 fork 已不导出 `BaseNavigationContainer`
// 等组装件；屏代码的 `expo-router/react-navigation` 由下方 vi.mock 指到同一份 core，context 同源。
import {
  BaseNavigationContainer,
  createNavigationContainerRef,
  createNavigatorFactory,
  TabRouter,
  useNavigationBuilder,
} from "@react-navigation/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { afterEach, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
  type SessionWallet,
} from "@sigla/account";
import {
  ChaseRunnerProvider,
  PerpsRuntimeProvider,
  useAssetCtx,
  useChaseRunner,
  useOpenOrders,
  useOrderTicket,
  usePlaceOrderAction,
  useTwapStates,
} from "@sigla/perps";
import { PerpMarket } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, createInfoClient, NetworkConfig } from "@sigla/shared-kernel";
import {
  createTestPlatformRuntime,
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { Sheet, useSheet, type SheetController } from "../../ui";
import { MobileChaseLifecycle } from "./chase/MobileChaseLifecycle";
import { PerpsPriceInput } from "./order-form/PerpsPriceInput";
import { PerpsOrderTicketProvider, usePerpsOrderTicketContext } from "./PerpsOrderTicketContext";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const native = vi.hoisted(() => ({
  state: "active",
  listeners: new Set<(state: string) => void>(),
}));
// 浮动 label 的 CSS transitions 载体（ADR-0136 决策 2）——真身在 jsdom 下 import 即炸。
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/foundation/radius")),
  ...(await vi.importActual("../../ui/patterns/field/Field")),
  // 功能自持原生 sheet 用真件（原生库走 nativeSheetFake 替身，默认 autoSettle）。
  ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../ui/infra/sheet-presence/sheetPresence")),
  // 本文件只验生命周期，替身把 Button 降成 Pressable。Best 自己就是 Pressable。
  Button: ({
    children,
    onPress,
    testID,
    disabled,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
    disabled?: boolean;
  }) =>
    createElement(
      "Pressable",
      { onPress, testID, disabled },
      createElement("Text", null, children),
    ),
}));
vi.mock("react-native-reanimated", async () =>
  (await import("../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("expo-router/react-navigation", () => vi.importActual("@react-navigation/core"));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return native.state;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      native.listeners.add(listener);
      return { remove: () => native.listeners.delete(listener) };
    },
  },
  Keyboard: { dismiss: () => undefined },
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  TextInput: "TextInput",
  Platform: { OS: "ios" },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react", () => ({
  Trans: ({ message }: { message: string }) => message,
  useLingui: () => ({
    _: (value: { message?: string; id: string }) => value.message ?? value.id,
    i18n: { _: (value: { message?: string; id: string }) => value.message ?? value.id },
  }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
/** 屏外一只真实的功能自持 sheet：验「半高 sheet 开着不暂停背后页面」。 */
const probeSheet = createRef<SheetController<void>>();
function ProbeSheet({ ref }: { ref: Ref<SheetController<void>> }) {
  const sheet = useSheet();
  useImperativeHandle(ref, () => sheet, [sheet]);
  return (
    <Sheet controller={sheet} testID="probe-sheet">
      <div>真实原生 sheet</div>
    </Sheet>
  );
}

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

function Navigator({ children }: { children: ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(TabRouter, { children });
  return (
    <NavigationContent>
      {state.routes.map((route) => (
        <div key={route.key}>{descriptors[route.key]!.render()}</div>
      ))}
    </NavigationContent>
  );
}
const Tabs = createNavigatorFactory(Navigator)();
function Empty() {
  return null;
}
function Trade() {
  return (
    <ScreenDemandBoundary>
      <PerpsOrderTicketProvider market={market} address={undefined}>
        <Ticket />
        <PerpsPriceInput market={market} />
        <AccountDisplay />
      </PerpsOrderTicketProvider>
    </ScreenDemandBoundary>
  );
}
function Ticket() {
  const demand = useScreenDemand();
  const active = demand.display;
  const ticket = usePerpsOrderTicketContext();
  const action = usePlaceOrderAction({
    ticket,
    side: "buy",
    confirmBeforeOrder: false,
    requestConfirmation: async () => true,
  });
  const runner = useChaseRunner();
  const quote = useAssetCtx("BTC", demand);
  return createElement("Ticket", { ticket, action, runner, active, quote });
}
function AccountDisplay() {
  const demand = useScreenDemand();
  const orders = useOpenOrders(address, demand).data;
  const twaps = useTwapStates(address, demand).data;
  return createElement("AccountDisplay", { orders, twaps });
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(["background", "tradingLoss", "identity", "terminate"] as const)(
  "真实导航/sheet/inactive 保留 Chase，%s 使用实际 runner 停机并验证挂腿",
  async (stop) => {
    vi.useFakeTimers();
    native.state = "active";
    const writes: Array<{ type: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as {
          type?: string;
          action?: { type: string };
          oid?: string;
        };
        if (body.action) {
          writes.push(body.action);
          return Response.json({
            status: "ok",
            response: {
              type: body.action.type,
              data: {
                statuses: body.action.type === "cancel" ? ["success"] : [{ resting: { oid: 578 } }],
              },
            },
          });
        }
        switch (body.type) {
          case "orderStatus":
            return Response.json({
              status: "order",
              order: { status: "canceled", order: { oid: 578, sz: "0.01" } },
            });
          case "l2Book":
            return Response.json({ coin: "BTC", time: 1, levels: [[], []] });
          case "clearinghouseState":
            return Response.json({
              marginSummary: {
                accountValue: "10000",
                totalMarginUsed: "0",
                totalNtlPos: "0",
                totalRawUsd: "10000",
              },
              crossMarginSummary: {
                accountValue: "10000",
                totalMarginUsed: "0",
                totalNtlPos: "0",
                totalRawUsd: "10000",
              },
              withdrawable: "10000",
              assetPositions: [],
              crossMaintenanceMarginUsed: "0",
              time: 1,
            });
          case "userFills":
          case "userFunding":
          case "frontendOpenOrders":
            return Response.json([]);
          case "userAbstraction":
            return Response.json("disabled");
          case "userFees":
            return Response.json({
              dailyUserVlm: [],
              userCrossRate: "0.00045",
              userAddRate: "0.00015",
            });
          case "perpDexs":
            return Response.json([null]);
          case "allPerpMetas":
            return Response.json([
              { universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }], collateralToken: 0 },
            ]);
          default:
            throw new Error(`未设置 ${body.type}`);
        }
      }),
    );
    const sdk = new FakeSubscriptionClient();
    const deps = {
      infoClient: createInfoClient(new NetworkConfig(null)),
      ...sdk.realtime(),
      network: "mainnet" as const,
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
    };
    const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const nav = createNavigationContainerRef<{ Trade: undefined; Markets: undefined }>();
    const root = createRoot();
    const render = (account = auth) =>
      root.render(
        <QueryClientProvider client={query}>
          <RuntimeRegistryProvider
            create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
          >
            <AccountSessionProvider value={account}>
              <TradingWriteIntentProvider renderExplainer={() => null}>
                <PerpsRuntimeProvider deps={deps}>
                  <ChaseRunnerProvider>
                    <MobileChaseLifecycle />
                    <BaseNavigationContainer ref={nav}>
                      <Tabs.Navigator>
                        <Tabs.Screen name="Trade" component={Trade} />
                        <Tabs.Screen name="Markets" component={Empty} />
                      </Tabs.Navigator>
                    </BaseNavigationContainer>
                    <ProbeSheet ref={probeSheet} />
                  </ChaseRunnerProvider>
                </PerpsRuntimeProvider>
              </TradingWriteIntentProvider>
            </AccountSessionProvider>
          </RuntimeRegistryProvider>
        </QueryClientProvider>,
      );
    const advance = async (ms = 50) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    const current = () =>
      root.container.queryAll((node) => node.type === "Ticket")[0]!.props as {
        ticket: ReturnType<typeof useOrderTicket>;
        action: ReturnType<typeof usePlaceOrderAction>;
        runner: NonNullable<ReturnType<typeof useChaseRunner>>;
        active: boolean;
      };
    const emit = async (state: string) => {
      await act(async () => {
        native.state = state;
        for (const listener of native.listeners) listener(state);
      });
      await advance();
    };
    try {
      await act(async () => render());
      await advance();
      await act(async () => {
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
              prevDayPx: "59000",
              dayNtlVlm: "1",
              oraclePx: "60000",
            },
          },
        );
        sdk.push(
          "bbo",
          { coin: "BTC" },
          {
            coin: "BTC",
            time: Date.now(),
            bbo: [
              { px: "60000", sz: "1", n: 1 },
              { px: "60001", sz: "1", n: 1 },
            ],
          },
        );
      });
      await advance();
      await act(async () => {
        // dex: ALL_DEXS（SIGLA-1290）——不传就对不上 openOrdersChannel.open 注册的 channel key。
        sdk.push("openOrders", { user: address, dex: "ALL_DEXS" }, { user: address, orders: [] });
      });
      await advance();
      const { ticket, runner } = current();
      await act(async () => {
        ticket.dispatch({ type: "switchOrderType", orderType: "chase" });
        ticket.dispatch({ type: "enterSize", value: "0.01" });
      });
      await act(async () => {
        expect(await current().action.run()).toMatchObject({
          ran: true,
          result: { status: "accepted" },
        });
      });
      const session = runner.active()[0]!;
      expect(session.currentLeg?.oid).toBe(578);
      await act(async () => nav.navigate("Markets"));
      await advance();
      expect(current().active).toBe(false);
      expect(current().ticket).toBe(ticket);
      expect(sdk.activeKeys()).toContain("bbo:BTC");
      expect(sdk.activeKeys()).not.toContain("activeAssetCtx:BTC");
      expect(sdk.activeKeys()).not.toContain("l2Book:BTC");
      expect(runner.active()).toHaveLength(1);
      const readAccount = () =>
        root.container.queryAll((node) => node.type === "AccountDisplay")[0]!.props;
      const hiddenAccount = readAccount();
      const pushAccountFrames = async () =>
        await act(async () => {
          sdk.push(
            "openOrders",
            { user: address, dex: "ALL_DEXS" },
            {
              user: address,
              orders: [
                {
                  coin: "BTC",
                  side: "B",
                  limitPx: "50000",
                  sz: "0.01",
                  origSz: "0.01",
                  oid: 578,
                  timestamp: 1,
                  orderType: "Limit",
                  isTrigger: false,
                  reduceOnly: false,
                  children: [],
                },
              ],
            },
          );
          sdk.push(
            "twapStates",
            { user: address },
            {
              user: address,
              states: [
                [
                  578,
                  {
                    coin: "BTC",
                    user: address,
                    side: "B",
                    sz: "0.01",
                    executedSz: "0",
                    executedNtl: "0",
                    minutes: 10,
                    randomize: false,
                    reduceOnly: false,
                    timestamp: 1,
                  },
                ],
              ],
            },
          );
        });
      // 🔒 ADR-0130 决策 2：失焦 ⇒ 账户 WS retain 归零 ⇒ 这两帧**根本没人在收**，
      // 屏上自然什么都不动（旧契约是「照收不渲」，SIGLA-700 改成「不收」）。
      await pushAccountFrames();
      await advance();
      expect(readAccount()).toBe(hiddenAccount);
      await act(async () => nav.navigate("Trade"));
      await advance();
      // 回屏即重订：真实 HL 重订阅补全量快照，假件不自动补，故这里显式再推一帧。
      await pushAccountFrames();
      await advance();
      expect(readAccount().orders).toHaveLength(1);
      expect(readAccount().twaps).toHaveLength(1);
      await advance();
      await act(async () => {
        void probeSheet.current!.present();
      });
      await advance();
      // 半高 sheet 不算遮挡（ADR-0148）：背后页面看得见，展示照常。
      expect(current().active).toBe(true);
      // sheet 不改数据需求（ADR-0115 修订）：票据与行情的订阅都还在。
      expect(sdk.activeKeys()).toContain("activeAssetCtx:BTC");
      expect(sdk.activeKeys()).toContain("l2Book:BTC");
      expect(runner.active()).toHaveLength(1);
      await act(async () => {
        probeSheet.current!.cancel();
      });
      await advance();
      expect(current().active).toBe(true);
      await emit("inactive");
      expect(current().active).toBe(false);
      expect(runner.active()).toHaveLength(1);
      await emit("active");
      expect(current().active).toBe(true);
      if (stop === "background") await emit("background");
      else if (stop === "tradingLoss") {
        await act(async () =>
          render({
            ...auth,
            state: {
              kind: "NeedsApproval",
              masterAddress: address,
              agentAddress: address,
              missing: ["builderFee"],
            },
          }),
        );
      } else if (stop === "identity") {
        await act(async () =>
          render({
            ...auth,
            masterWallet: {
              ...wallet,
              address: asAddress("0x2222222222222222222222222222222222222222"),
            },
            state: {
              kind: "Ready",
              masterAddress: asAddress("0x2222222222222222222222222222222222222222"),
              agentAddress: address,
              builderFeeApprovedTenthsOfBp: 5,
            },
          }),
        );
      } else
        await act(async () => {
          await runner.terminate(session.chaseId);
        });
      await advance();
      expect(runner.active()).toHaveLength(0);
      expect(writes.filter((write) => write.type === "cancel")).toHaveLength(
        stop === "terminate" ? 1 : 0,
      );
      if (stop !== "terminate") expect(runner.get(session.chaseId)?.currentLeg?.oid).toBe(578);
      if (stop === "background") expect(sdk.activeKeys()).not.toContain("bbo:BTC");
      const count = writes.length;
      await emit("active");
      await advance(2000);
      expect(runner.active()).toHaveLength(0);
      expect(writes).toHaveLength(count);
    } finally {
      await act(async () => root.unmount());
      query.clear();
    }
    await advance();
    expect(sdk.activeKeys()).toEqual([]);
    expect(native.listeners.size).toBe(0);
    expect(AppState.currentState).toBe("active");
  },
);
