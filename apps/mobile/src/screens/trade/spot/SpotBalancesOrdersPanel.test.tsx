// 现货底部区按 perps 骨架重排的接线证据（SIGLA-596）：
//   - LineTabs = `Balances` / `Open Orders (n)`，计数含运行中的 TWAP，与 perps 面同源；
//   - 右侧 `Cancel all` 只在 Orders tab 且有可见挂单时出现，且先过统一写入口门；
//   - `History` 落既有 HistoryScreen（不新建屏）；
//   - 未登录态文案与摆位同 perps 面板；
//   - Balances 行吃 `useSpotBalanceRows`（壳零派生）。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, type TestPerpsRuntimeOptions } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotBalanceFields } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket } from "@sigla/spot/testing";

import { SpotBalancesOrdersPanel } from "./SpotBalancesOrdersPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ADDRESS = asAddress("0x1111111111111111111111111111111111111111");

const mocks = vi.hoisted(() => ({
  /** 写意图门的 guard：真 `useTradingWriteEntryAction` 每次 run 经它裁决一次，true = 放行。 */
  entryGuard: vi.fn<() => boolean>(() => true),
  presentCancelAll: vi.fn(async () => ({ status: "cancelled" as const })),
  cancelCancelAll: vi.fn(),
  navigate: vi.fn(),
  projectionArgs: vi.fn(),
  visibleRows: [] as ReadonlyArray<{ readonly type: string }>,
  /** Active TWAP（HL `twapStates` 行）：fake perps runtime 推给真 `useTwapStates`。 */
  twaps: [] as NonNullable<TestPerpsRuntimeOptions["twapStates"]>,
  chases: [] as ReadonlyArray<unknown>,
  balances: [] as ReadonlyArray<SpotBalanceFields>,
  hideBalances: false,
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: mocks.navigate }) }));
function translate(
  descriptor: { message?: string; id?: string; values?: Record<string, unknown> } | string,
): string {
  if (typeof descriptor === "string") return descriptor;
  const message = descriptor.message ?? descriptor.id ?? "";
  const values = descriptor.values ?? {};
  return message.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  );
}
function linguiMock() {
  return {
    Trans: "Trans",
    useLingui: () => ({
      t: (source: TemplateStringsArray | string) =>
        typeof source === "string" ? source : source.join(""),
      _: translate,
      i18n: { _: translate },
    }),
  };
}
vi.mock("@lingui/react", linguiMock);
vi.mock("@lingui/react/macro", linguiMock);
vi.mock("../twapTerminateActions", () => ({ useTwapTerminateActions: () => vi.fn() }));

/** 一条运行中的 TWAP 母单（只摆 Strategy 计数要的字段语义）。 */
function activeTwap(coin: string): NonNullable<TestPerpsRuntimeOptions["twapStates"]>[number] {
  return {
    twapId: 1,
    state: {
      coin,
      side: "buy",
      sz: "10",
      executedSz: "0",
      executedNtl: "0",
      minutes: 30,
      randomize: false,
      reduceOnly: false,
      timestamp: 1,
    },
  };
}
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => mocks.hideBalances,
}));
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentSpotAssetLogoIdentity: (tokenId: string) => ({ kind: "spot", tokenId }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888" }),
}));
// SwipeTabs 的替身：只保留「tab 触发器 + 当前面的 right + 当前面的内容」这三样可断言的结构。
// 横滑手势、指示条几何与 pager 高度归 SwipeTabs 自己的用例（src/ui/patterns/swipe-tabs/SwipeTabs.test.tsx）。
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  // 批量撤单 sheet 归本面（ADR-0233）：present 计数即「挂上了」，生命周期归 ui/infra/sheet 的用例。
  useSheet: () => ({
    present: mocks.presentCancelAll,
    confirm: vi.fn(),
    cancel: mocks.cancelCancelAll,
  }),
  Sheet: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement("Sheet", { testID }, children),
  Button: ({
    children,
    onPress,
    testID,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
  }) => createElement("Pressable", { testID, onPress }, createElement("Text", null, children)),
  IconButton: ({
    testID,
    onPress,
    accessibilityLabel,
  }: {
    testID?: string;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => createElement("Pressable", { testID, onPress, accessibilityLabel }),
  ...(await vi.importActual("../../../ui/foundation/radius")),
  Coin: "Coin",
  SwipeTabs: ({
    tabs,
    value,
    onChange,
    testID,
  }: {
    readonly tabs: ReadonlyArray<{
      readonly value: string;
      readonly label: string;
      readonly right?: ReactNode;
      readonly render: () => ReactNode;
    }>;
    readonly value: string;
    readonly onChange: (value: string) => void;
    readonly testID: string;
  }) => {
    const active = tabs.find((tab) => tab.value === value);
    return createElement(
      "SwipeTabs",
      { testID },
      ...tabs.map((tab) =>
        createElement("Pressable", {
          key: tab.value,
          testID: `${testID}-${tab.value}`,
          label: tab.label,
          onPress: () => onChange(tab.value),
        }),
      ),
      active?.right,
      active?.render(),
    );
  },
}));
vi.mock("../OrdersCancelAllSheet", () => ({
  OrdersCancelAllSheet: "OrdersCancelAllSheet",
}));
vi.mock("../OpenOrdersSection", () => ({ OpenOrdersSection: "OpenOrdersSection" }));
vi.mock("../useActiveChases", () => ({ useActiveChases: () => mocks.chases }));
vi.mock("../useMobileCancelFeedback", () => ({ useMobileCancelFeedback: () => ({}) }));
vi.mock("../useOpenOrdersProjection", () => ({
  useOpenOrdersProjection: (...args: unknown[]) => {
    mocks.projectionArgs(...args);
    return {
      values: { type: "all", side: "all", market: "all", ordering: null },
      projection: {
        visibleRows: mocks.visibleRows,
        matchingCount: mocks.visibleRows.length,
        totalCount: mocks.visibleRows.length,
        isFilteredEmpty: false,
        marketOptions: [],
      },
      hasActiveMarket: false,
      hasActiveFilters: false,
      isLoading: false,
      onChange: vi.fn(),
      onClearFilters: vi.fn(),
    };
  },
}));
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));

function balance(coin: string, token: number, total: string, hold = "0"): SpotBalanceFields {
  return { coin, token, total, hold, entryNtl: "0" };
}

// spot 读走真 hook + fake runtime：HYPE/USDC 一个市场（markPx 42.5 ⇒ 估值），USDC 恒按 1 估；
// 只有 HYPE 有 token metadata（weiDecimals 8 / tokenId 0xhype），其余币无元数据、无估值。
// 市场挂在 `@150`，与 Strategy 用例的 TWAP 母单 coin（`@107`）不相交，TWAP 投影照旧走不到 spot 市场。
const HYPE_USDC = new SpotMarket({
  name: "HYPE",
  quote: "USDC",
  tokenIdx: 150,
  quoteTokenIdx: 0,
  assetIndex: 150,
  wsCoin: "@150",
  szDecimals: 2,
  tokenId: "0xhype",
  isCanonical: false,
  isStrict: true,
});

function withSpot(node: ReactNode) {
  const runtime = createTestSpotRuntime({
    markets: [HYPE_USDC],
    tokens: [
      {
        name: "HYPE",
        displayName: "HYPE",
        index: 150,
        tokenId: "0xhype",
        szDecimals: 2,
        weiDecimals: 8,
        evmContract: null,
        isHyperEvmNative: false,
      },
    ],
    balances: mocks.balances,
    assetCtxs: [
      {
        coin: "@150",
        markPx: "42.5",
        midPx: "42.5",
        prevDayPx: "42.5",
        dayNtlVlm: "0",
        circulatingSupply: "0",
      },
    ],
  });
  return (
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(spotRuntimeSlot, runtime),
          // perp universe 留空、Active TWAP 按用例摆：真 `usePerpMarkets` / `useTwapStates` 读它。
          bindRuntime(
            perpsRuntimeSlot,
            createTestPerpsRuntime({ markets: [], twapStates: mocks.twaps }),
          ),
        ]}
      >
        <TradingWriteIntentAdapterProvider
          gateKind="Ready"
          guard={mocks.entryGuard}
          requestEnableTrading={() => undefined}
          connect={() => undefined}
        >
          {node}
        </TradingWriteIntentAdapterProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 让 fake runtime 的元数据 / 余额首拉与 ctx 首帧落地。 */
async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

function queryAllByTestId(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = queryAllByTestId(container, testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

/**
 * Cancel all 按钮是以 `bulkAction` 元素传进 `OpenOrdersSection` 的（挂单区内部摆位），
 * 而这里 `OpenOrdersSection` 被替身成宿主件 ⇒ 元素只停在 props 上、不进渲染树，
 * 故断言走 prop 而不是 testID 查找。
 */
function cancelAllAction(
  container: TestInstance,
): { props: { testID?: string; onPress?: () => void } } | undefined {
  const section = container.queryAll((el) => el.type === "OpenOrdersSection")[0];
  return section?.props.bulkAction as
    { props: { testID?: string; onPress?: () => void } } | undefined;
}

function collectText(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(collectText).join("");
}

/**
 * `<Trans>` 经 macro 编译后文案落在 `message` prop 上（子树里没有文本节点），
 * 故文案断言走这里，不走 {@link collectText}。
 */
function transMessages(container: TestInstance): string[] {
  return container
    .queryAll((element) => element.type === "Trans")
    .map((element) => String(element.props.message));
}

/** 未登录态传 `null`（不能用默认参数的 `undefined`——那正是被测的登出身份）。 */
async function renderPanel(signedIn: ReturnType<typeof asAddress> | null = ADDRESS) {
  const address = signedIn ?? undefined;
  const renderer = createRoot({ textComponentTypes: ["Text", "Trans"] });
  await act(async () => renderer.render(withSpot(<SpotBalancesOrdersPanel address={address} />)));
  await settle();
  return renderer;
}

async function switchTo(renderer: Awaited<ReturnType<typeof renderPanel>>, tab: string) {
  await act(async () => getByTestId(renderer.container, `spot-panel-tab-${tab}`).props.onPress());
}

describe("SpotBalancesOrdersPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.entryGuard.mockReturnValue(true);
    mocks.visibleRows = [];
    mocks.twaps = [];
    mocks.chases = [];
    mocks.balances = [balance("HYPE", 150, "2.5", "0.5"), balance("USDC", 0, "100")];
  });

  it("tab 骨架同 perps：Balances / Open orders / Strategy 三面各自计数", async () => {
    mocks.visibleRows = [{ type: "spot" }, { type: "perps" }];
    // 母单要过 portfolio 的市场投影（SIGLA-1222），至少带 coin。
    mocks.twaps = [activeTwap("@107")];
    // 活跃 Chase（perps + spot 合计）与 TWAP 同计入 Strategy。
    mocks.chases = [{}, {}];
    const renderer = await renderPanel();

    expect(getByTestId(renderer.container, "spot-panel-tab-balances").props.label).toBe("Balances");
    expect(getByTestId(renderer.container, "spot-panel-tab-orders").props.label).toBe(
      "Open Orders (2)",
    );
    expect(getByTestId(renderer.container, "spot-panel-tab-strategy").props.label).toBe(
      "Strategy (3)",
    );
    // 现货没有持仓能力 ⇒ 没有 Close all（缺席，而不是禁用）。
    expect(transMessages(renderer.container)).not.toContain("Close all");
    await act(async () => renderer.unmount());
  });

  it("Strategy 是账户级：名下活跃的实盘策略部署也计入（SIGLA-2055）", async () => {
    mocks.chases = [{}];
    const renderer = createRoot({ textComponentTypes: ["Text", "Trans"] });
    const live = {
      deploymentId: "d-1",
      scriptId: "s-1",
      coin: "BTC",
      direction: "long" as const,
      scriptName: "RSI Dip Buyer",
      versionNumber: 3,
    };
    await act(async () =>
      renderer.render(
        withSpot(<SpotBalancesOrdersPanel address={ADDRESS} liveDeployments={[live]} />),
      ),
    );
    await settle();

    expect(getByTestId(renderer.container, "spot-panel-tab-strategy").props.label).toBe(
      "Strategy (2)",
    );
    await act(async () => renderer.unmount());
  });

  it("Balances 行吃 spot 投影：按估值降序、估不出值印 —、零余额不进列表", async () => {
    mocks.balances = [
      balance("USDC", 0, "100"),
      balance("HYPE", 150, "2.5"),
      balance("PURR", 1, "10"),
      balance("GONE", 2, "0"),
    ];
    const renderer = await renderPanel();

    const rows = renderer.container.queryAll((element) =>
      String(element.props.testID ?? "").startsWith("spot-balance-"),
    );
    expect(
      rows
        .filter((row) => !/^spot-balance-(value|available|total)-/.test(String(row.props.testID)))
        .map((row) => String(row.props.testID)),
    ).toEqual(["spot-balance-HYPE", "spot-balance-USDC", "spot-balance-PURR"]);
    expect(collectText(getByTestId(renderer.container, "spot-balance-value-HYPE"))).toBe("$106.25");
    expect(collectText(getByTestId(renderer.container, "spot-balance-value-PURR"))).toBe("—");
    await act(async () => renderer.unmount());
  });

  it("余额按 token 自己的 weiDecimals 向下取整印，不四舍五入把余额印大", async () => {
    mocks.balances = [balance("HYPE", 150, "1.999999999", "0.5")];
    const renderer = await renderPanel();

    const row = collectText(getByTestId(renderer.container, "spot-balance-HYPE"));
    expect(row).toContain("1.99999999");
    expect(row).not.toContain("2.0000");
    // 可动用额 = total − hold，同一精度口径。
    expect(row).toContain("1.49999999");
    await act(async () => renderer.unmount());
  });

  // 可动用额 / 持有量 / USDC 估值都是「我有多少」，属 Hide balances 辖域（ADR-0137 / SIGLA-1082）。
  it("Hide balances 开时余额三格只剩掩码、估值缺席仍是 —；关闭恢复", async () => {
    mocks.balances = [balance("HYPE", 150, "2.5"), balance("PURR", 1, "10")];
    mocks.hideBalances = true;
    const masked = await renderPanel();
    try {
      expect(collectText(getByTestId(masked.container, "spot-balance-available-HYPE"))).toBe(
        "Available ••••••",
      );
      expect(collectText(getByTestId(masked.container, "spot-balance-total-HYPE"))).toBe("••••••");
      expect(collectText(getByTestId(masked.container, "spot-balance-value-HYPE"))).toBe("••••••");
      expect(collectText(getByTestId(masked.container, "spot-balance-value-PURR"))).toBe("—");
    } finally {
      mocks.hideBalances = false;
      await act(async () => masked.unmount());
    }

    const shown = await renderPanel();
    expect(collectText(getByTestId(shown.container, "spot-balance-total-HYPE"))).toBe("2.5");
    expect(collectText(getByTestId(shown.container, "spot-balance-value-HYPE"))).toBe("$106.25");
    await act(async () => shown.unmount());
  });

  it("有 token metadata 的行按稳定协议身份取 logo；没有就退回生成头像（不按 sym 猜）", async () => {
    const renderer = await renderPanel();

    const coins = renderer.container.queryAll((element) => element.type === "Coin");
    expect(coins.map((element) => element.props.identity)).toEqual([
      { kind: "spot", tokenId: "0xhype" },
      undefined,
    ]);
    await act(async () => renderer.unmount());
  });

  it("空余额出空态而不是空白", async () => {
    mocks.balances = [];
    const renderer = await renderPanel();

    expect(getByTestId(renderer.container, "spot-balances-empty")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("Orders tab 渲染与 perps 面同源的挂单区（跨 context 行 + 筛选排序）", async () => {
    const renderer = await renderPanel();
    expect(renderer.container.queryAll((el) => el.type === "OpenOrdersSection")).toHaveLength(0);

    await switchTo(renderer, "orders");

    expect(renderer.container.queryAll((el) => el.type === "OpenOrdersSection")).toHaveLength(1);
    expect(queryAllByTestId(renderer.container, "spot-balance-HYPE")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("挂单区按现货面取数：surface 传 spot，`Market: Active` 才指当前现货市场", async () => {
    const renderer = await renderPanel();

    expect(mocks.projectionArgs).toHaveBeenCalledWith(ADDRESS, "spot");
    await act(async () => renderer.unmount());
  });

  it("Cancel all 只在 Orders tab 且有可见挂单时出现", async () => {
    const renderer = await renderPanel();
    expect(cancelAllAction(renderer.container)).toBeUndefined();

    // Orders tab 但零可见挂单 → 仍不出。
    await switchTo(renderer, "orders");
    expect(cancelAllAction(renderer.container)).toBeUndefined();
    await act(async () => renderer.unmount());

    mocks.visibleRows = [{ type: "spot" }];
    const withOrders = await renderPanel();
    await switchTo(withOrders, "orders");
    expect(cancelAllAction(withOrders.container)?.props.testID).toBe("spot-orders-cancel-all");
    // 回到 Balances 就收起（同位不同档，与 perps 面一致）。
    await switchTo(withOrders, "balances");
    expect(cancelAllAction(withOrders.container)).toBeUndefined();
    await act(async () => withOrders.unmount());
  });

  it("Cancel all 先过统一写入口门，放行才呈现本面自持的批量撤单 sheet；门不放行什么都不做", async () => {
    mocks.visibleRows = [{ type: "spot" }];
    const renderer = await renderPanel();
    await switchTo(renderer, "orders");

    await act(async () => {
      cancelAllAction(renderer.container)?.props.onPress?.();
      await Promise.resolve();
    });
    expect(mocks.entryGuard).toHaveBeenCalledTimes(1);
    expect(mocks.presentCancelAll).toHaveBeenCalledTimes(1);
    // 确认框与本面挂单区收同一个 surface，否则「看到什么就撤什么」在 Market: Active 下会错位。
    const [body] = renderer.container.queryAll((el) => el.type === "OrdersCancelAllSheet");
    expect(body?.props.surface).toBe("spot");

    mocks.entryGuard.mockReturnValue(false);
    await act(async () => {
      cancelAllAction(renderer.container)?.props.onPress?.();
      await Promise.resolve();
    });
    expect(mocks.presentCancelAll).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("History 落既有 HistoryScreen（读路径，不过写入口门）", async () => {
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "spot-panel-history").props.onPress());

    expect(mocks.navigate).toHaveBeenCalledWith("/history");
    expect(mocks.entryGuard).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("未登录态：出登录提示，余额行与挂单区都不渲染", async () => {
    const renderer = await renderPanel(null);

    expect(queryAllByTestId(renderer.container, "spot-balance-HYPE")).toHaveLength(0);
    expect(renderer.container.queryAll((el) => el.type === "OpenOrdersSection")).toHaveLength(0);
    // 文案与摆位同 perps 面板（Trans 子串）。
    expect(transMessages(renderer.container)).toContain("Sign in to view balances and open orders");
    await act(async () => renderer.unmount());
  });
});
