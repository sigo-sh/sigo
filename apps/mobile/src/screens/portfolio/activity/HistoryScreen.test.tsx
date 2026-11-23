// History 屏下拉刷新的**按 tab 条件挂载**证据（SIGLA-642）+ tab 骨架证据（SIGLA-827）+
// 横滑接线证据（SIGLA-838）。
//
// 🔒 为什么非要下拉刷新这条测试：每个非表格 tab 各自一个 ScrollView（横滑页身），控件若无条件挂上，
// 在 WS 驱动的 5 个 tab 上就成了「下拉了但什么都没发生」的空承诺——设备上一眼看不出差别（转圈照样
// 转），只有把「控件在不在」钉在 tab 身份上才抓得住。
//
// 一级 tab 现在是横滑 pager（`SwipePager`）：假 pager 只渲染子节点，页的挂载窗口仍由真 `SwipePager` /
// `useSwipeTabsPager` 决定——本文件用 `switchTab` 直接调 `LineTabs` 的 `onChange`（等价「点击切
// tab」，与「横滑切 tab」共用同一条 `setTab`），断言的是「提交后的 tab 对应哪份真实内容」，不断言
// 手势本身（手势验证归 `verify-mobile`，见 apps/mobile/CLAUDE.md SIGLA-676/686/604）。
import {
  act,
  createElement,
  useEffect,
  useImperativeHandle,
  type ReactNode,
  type Ref,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { lendingRuntimeSlot } from "@sigla/lending";
import { createTestLendingRuntime } from "@sigla/lending/testing";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { selectPerpMarket } from "@sigla/perps/shell";
import {
  createTestPerpsRuntime,
  type TestPerpsRuntime,
  type TestPerpsRuntimeOptions,
} from "@sigla/perps/testing";
import { portfolioRuntimeSlot } from "@sigla/portfolio";
import {
  createTestPortfolioRuntime,
  type TestPortfolioRuntimeOptions,
} from "@sigla/portfolio/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { queryRefreshControl } from "../../../ui/testing";
import { HistoryScreen } from "./HistoryScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  projectOpenOrders: vi.fn(),
  clearFilters: vi.fn(),
  updateTable: vi.fn(),
  twapFilter: { type: "all", side: "all", market: "all" } as Record<string, string>,
  terminateActionFor: vi.fn(),
  cancelFeedback: { terminateTwap: vi.fn() },
  transferAction: "all",
}));

const EMPTY_OPEN_ORDERS_READ = {
  values: { side: "all", market: "all", ordering: null },
  projection: {
    visibleRows: [],
    matchingCount: 0,
    totalCount: 0,
    isFilteredEmpty: false,
    marketOptions: [],
  },
  hasActiveMarket: false,
  hasActiveFilters: false,
  isLoading: false,
  onChange: vi.fn(),
  onClearFilters: vi.fn(),
};

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
// pager 的原生命令（点击/横滑切 tab 走 setPage）在 node 里没有实现，给一只记账用的替身。
vi.mock("react-native-pager-view", () => {
  const PagerViewMock = ({
    children,
    ref,
    ...props
  }: {
    children: ReactNode;
    ref: Ref<unknown>;
  }) => {
    useImperativeHandle(ref, () => ({ setPage: vi.fn(), setPageWithoutAnimation: vi.fn() }));
    return createElement("PagerView", props, children);
  };
  return { default: PagerViewMock };
});
vi.mock("@lingui/react", () => {
  // 带占位符的描述符（`msg({ message: \`Active (${{ count }})\` })`）按其 values 插值。
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(/\{(\w+)\}/g, (_match, key: string) =>
          String(message.values?.[key] ?? ""),
        );
  return { useLingui: () => ({ _: translate, i18n: { locale: "en-US", _: translate } }) };
});
vi.mock("expo-router", () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock("../../trade/twapTerminateActions", () => ({
  useTwapTerminateActions: () => mocks.terminateActionFor,
}));
// Action 筛选谓词与 filtered-empty 判据走真实内核（SIGLA-833）——壳只喂偏好，断言要落在真实投影上。
// 三份聚合读（账户活动 / 资金流水 / TWAP）走真 `@sigla/portfolio` hook：perps / spot / outcome /
// portfolio / lending 五份 fake runtime 摆 wire（见 `renderHistory`），不 mock 包根（ADR-0323 §5）。
vi.mock("../../../platform/account-activity/useAccountActivityPreferences", () => ({
  useAccountActivityPreferences: () => ({
    preferences: {
      tables: {
        tradeHistory: { aggregate: false },
        transfers: { action: mocks.transferAction },
        twap: mocks.twapFilter,
      },
    },
    updateTable: mocks.updateTable,
    clearFilters: mocks.clearFilters,
  }),
}));
vi.mock("../../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () => ({ address: "0xabc" }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
// 转账表的桥腿匹配读 Across indexer（全局 fetch）：回空表，桥腿行退回泛化语义，不打真网络。
vi.stubGlobal(
  "fetch",
  vi.fn(
    async () =>
      new Response("[]", { status: 200, headers: { "content-type": "application/json" } }),
  ),
);
vi.mock("../../../ui", async () => ({
  Screen: "Screen",
  Header: "Header",
  LineTabs: "LineTabs",
  PullRefreshControl: "PullRefreshControl",
  ...(await vi.importActual("../../../ui/primitives/pill-tabs/PillTabs")),
  // 横滑三件用真件：页的挂载窗口（选中±1）与「只有提交的 tab 渲染真实内容」是本文件的断言对象。
  ...(await vi.importActual("../../../ui/infra/swipe-pager/SwipePager")),
  ...(await vi.importActual("../../../ui/infra/swipe-pager/useSwipeTabsPager")),
}));
vi.mock("../../../platform/account-activity/ActivityFilterBar", () => ({
  ActivityFilterBar: "ActivityFilterBar",
}));
vi.mock("../../trade/OpenOrdersSection", () => ({ OpenOrdersSection: "OpenOrdersSection" }));
vi.mock("../../trade/useMobileCancelFeedback", () => ({
  useMobileCancelFeedback: () => mocks.cancelFeedback,
}));
vi.mock("../../trade/positions/TwapCard", () => ({ TwapCardRow: "TwapCardRow" }));
vi.mock("../../trade/useOpenOrdersProjection", () => ({
  projectOpenOrders: mocks.projectOpenOrders,
}));
vi.mock("./historyCards", () => ({
  HISTORY_CARD_SHAPE: { openOrder: { fields: 4 } },
  HistoryCardListSkeleton: "HistoryCardListSkeleton",
  InterestCard: "InterestCard",
  TradeCard: "TradeCard",
  TransferCard: "TransferCard",
  TwapHistoryCard: "TwapHistoryCard",
}));
vi.mock("./HistoryTableState", () => ({ FilteredEmptyNote: "FilteredEmptyNote" }));
vi.mock("./historyTables", () => ({
  FundingHistoryTable: "FundingHistoryTable",
  OrderHistoryTable: "OrderHistoryTable",
  TradeHistoryTable: "TradeHistoryTable",
  HistoryFilters: ({ children }: { children: ReactNode }) => children,
}));

function hostWith(container: TestInstance, type: string): TestInstance {
  const matches = container.queryAll((element) => element.type === type);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing ${type}`);
  return match;
}

type TwapActiveDto = NonNullable<TestPerpsRuntimeOptions["twapStates"]>[number];
type UserFillDto = NonNullable<TestPerpsRuntimeOptions["fills"]>[number];
type TwapHistoryDto = Awaited<ReturnType<TestPerpsRuntime["info"]["getTwapHistory"]>>[number];

/** 各用例摆的 wire：TWAP 三子表（perps 读口）+ 非资金费账本（portfolio 读口）。 */
const seed: {
  twapStates: ReadonlyArray<TwapActiveDto>;
  twapHistory: ReadonlyArray<TwapHistoryDto>;
  twapFills: ReadonlyArray<UserFillDto>;
  ledger: NonNullable<TestPortfolioRuntimeOptions["ledger"]>;
  /** 永续交易页当前市场（账户活动的 `activeMarketKey` 据它出 `perp:<coin>`）；不给 = 不动。 */
  activePerpCoin: string | undefined;
} = { twapStates: [], twapHistory: [], twapFills: [], ledger: [], activePerpCoin: undefined };

/** 经真写入口切永续交易页市场。 */
function ActivePerpMarket({ coin }: { readonly coin: string | undefined }) {
  useEffect(() => {
    if (coin !== undefined) selectPerpMarket(coin);
  }, [coin]);
  return null;
}

/** spot 母单 join 的市场：canonical `PURR/USDC`（TWAP 行的 marketKey 取 wsCoin）。 */
const PURR = {
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "PURR/USDC",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x01",
  isCanonical: true,
  isStrict: true,
};

/** 让 React Query 的通知批与 feed 合帧（rAF）落地。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

async function renderHistory(openOrders: Partial<typeof EMPTY_OPEN_ORDERS_READ> = {}) {
  mocks.projectOpenOrders.mockReturnValue({ ...EMPTY_OPEN_ORDERS_READ, ...openOrders });
  const perps = createTestPerpsRuntime({
    markets: [{ coin: "BTC" }, { coin: "ETH" }],
    twapStates: seed.twapStates,
  });
  // TWAP History / Fill History 读口（HL `twapHistory` / `userTwapSliceFills` 已归一的 DTO）。
  perps.info.getTwapHistory = vi.fn(() => Promise.resolve(seed.twapHistory));
  perps.info.getTwapSliceFills = vi.fn(() => Promise.resolve(seed.twapFills));
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(perpsRuntimeSlot, perps),
            bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ markets: [PURR] })),
            bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
            bindRuntime(lendingRuntimeSlot, createTestLendingRuntime()),
            bindRuntime(portfolioRuntimeSlot, createTestPortfolioRuntime({ ledger: seed.ledger })),
          ]}
        >
          <ActivePerpMarket coin={seed.activePerpCoin} />
          <HistoryScreen />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await settle();
  return Object.assign(renderer, { perps });
}

/**
 * 首拉之后的重取一律挂起（在途），返回此刻两条 perps 读口的调用数——下拉手势「这一发有没有落地」
 * 由在途的请求驱动，断言重取打了哪张表就看哪条读口多了一次。
 */
function holdHistoryRefetch(perps: TestPerpsRuntime): {
  readonly orderReads: number;
  readonly fillReads: number;
} {
  const orders = vi.spyOn(perps.info, "getHistoricalOrders");
  const fills = vi.spyOn(perps.info, "getUserFills");
  const counts = { orderReads: orders.mock.calls.length, fillReads: fills.mock.calls.length };
  orders.mockImplementation(() => new Promise<never>(() => undefined));
  fills.mockImplementation(() => new Promise<never>(() => undefined));
  return counts;
}

async function switchTab(renderer: { container: TestInstance }, tab: string) {
  const tabs = hostWith(renderer.container, "LineTabs");
  const onChange = tabs.props.onChange as (value: string) => void;
  await act(async () => onChange(tab));
}

describe("History 屏下拉刷新按 tab 条件挂（SIGLA-642）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("默认的 open orders tab 不挂控件——它走 WS + 5s 兜底，下拉是空承诺", async () => {
    const renderer = await renderHistory();

    expect(queryRefreshControl(renderer.container)).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it.each(["open", "twap", "funding", "interest", "transfers"])(
    "%s tab 无下拉刷新（都有自动通道或本地状态）",
    async (tab) => {
      const renderer = await renderHistory();
      await switchTab(renderer, tab);

      expect(queryRefreshControl(renderer.container)).toBeUndefined();
      await act(async () => renderer.unmount());
    },
  );

  it("orders tab 挂控件，onRefresh 打订单历史整表重取，refreshing 由这一发在途驱动", async () => {
    const renderer = await renderHistory();
    await switchTab(renderer, "orders");
    await settle();
    const { orderReads, fillReads } = holdHistoryRefetch(renderer.perps);

    const control = queryRefreshControl(renderer.container);
    expect(control?.props.refreshing).toBe(false);
    await act(async () => control?.props.onRefresh());

    expect(queryRefreshControl(renderer.container)?.props.refreshing).toBe(true);
    expect(renderer.perps.info.getHistoricalOrders).toHaveBeenCalledTimes(orderReads + 1);
    expect(renderer.perps.info.getUserFills).toHaveBeenCalledTimes(fillReads);
    await act(async () => renderer.unmount());
  });

  it("trades tab 挂控件，走成交表自己那条通道，两张表的刷新态不互相冒充", async () => {
    const renderer = await renderHistory();
    await switchTab(renderer, "trades");
    await settle();
    const { orderReads, fillReads } = holdHistoryRefetch(renderer.perps);

    const control = queryRefreshControl(renderer.container);
    expect(control?.props.refreshing).toBe(false);
    await act(async () => control?.props.onRefresh());

    expect(queryRefreshControl(renderer.container)?.props.refreshing).toBe(true);
    expect(renderer.perps.info.getUserFills).toHaveBeenCalledTimes(fillReads + 1);
    expect(renderer.perps.info.getHistoricalOrders).toHaveBeenCalledTimes(orderReads);
    await act(async () => renderer.unmount());
  });

  it("订单历史在刷时切去 trades，转圈态不跟着串过去", async () => {
    const renderer = await renderHistory();
    await switchTab(renderer, "orders");
    await settle();
    holdHistoryRefetch(renderer.perps);
    await act(async () => queryRefreshControl(renderer.container)?.props.onRefresh());
    expect(queryRefreshControl(renderer.container)?.props.refreshing).toBe(true);

    await switchTab(renderer, "trades");

    expect(queryRefreshControl(renderer.container)?.props.refreshing).toBe(false);
    await act(async () => renderer.unmount());
  });
});

describe("横滑：相邻页在场但只留空壳，不挂真实内容（SIGLA-838）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("切到 twap：选中±1 的 open/orders 两页在场（挂载窗口），但页内没有各自的真实内容", async () => {
    const renderer = await renderHistory();
    await switchTab(renderer, "twap");

    const page = (value: string) =>
      renderer.container.queryAll((el) => el.props.testID === `history-tab-page-${value}`)[0];

    const openPage = page("open");
    const ordersPage = page("orders");
    const twapPage = page("twap");
    expect(openPage).toBeDefined();
    expect(ordersPage).toBeDefined();
    expect(twapPage).toBeDefined();

    // 挂载窗口在场（SIGLA-604 的邻页机制），但不是当前提交的 tab ⇒ renderPage 留空壳，
    // 内部零组件、零数据 hook——不因为「碰巧滑到隔壁」多发一组账户活动读。
    expect(openPage?.queryAll((el) => el.type === "ActivityFilterBar")).toHaveLength(0);
    expect(ordersPage?.queryAll((el) => el.type === "OrderHistoryTable")).toHaveLength(0);

    // 只有当前提交的 twap 页渲染真实内容（TwapSubTabs 的三个 pill）。
    expect(
      twapPage?.queryAll((el) => el.type === "Pressable" && el.props.accessibilityRole === "tab"),
    ).toHaveLength(3);

    await act(async () => renderer.unmount());
  });
});

describe("Open Orders tab 复用交易页挂单卡 + Cancel（SIGLA-829）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("默认 tab 就是 open：挂 ActivityFilterBar(openOrders) 与无 Edit 的 OpenOrdersSection，读同一份投影", async () => {
    const renderer = await renderHistory();

    const filterBar = hostWith(renderer.container, "ActivityFilterBar");
    expect(filterBar.props.table).toBe("openOrders");
    expect(filterBar.props.marketOptions).toBe(EMPTY_OPEN_ORDERS_READ.projection.marketOptions);
    expect(filterBar.props.onChange).toBe(EMPTY_OPEN_ORDERS_READ.onChange);

    const section = hostWith(renderer.container, "OpenOrdersSection");
    expect(section.props.allowEdit).toBe(false);
    expect(section.props.read).toEqual(EMPTY_OPEN_ORDERS_READ);
    await act(async () => renderer.unmount());
  });

  it("挂单还没到齐（零行）时铺骨架，不提前印「没有挂单」", async () => {
    const renderer = await renderHistory({ isLoading: true });

    expect(renderer.container.queryAll((el) => el.type === "OpenOrdersSection")).toHaveLength(0);
    expect(renderer.container.queryAll((el) => el.type === "HistoryCardListSkeleton")).toHaveLength(
      1,
    );
    await act(async () => renderer.unmount());
  });

  it("挂单已到齐（哪怕在飞的是二次刷新）就直接渲染，不因 isLoading 卡在骨架", async () => {
    const renderer = await renderHistory({
      isLoading: true,
      projection: { ...EMPTY_OPEN_ORDERS_READ.projection, totalCount: 1 },
    });

    expect(hostWith(renderer.container, "OpenOrdersSection")).toBeDefined();
    expect(renderer.container.queryAll((el) => el.type === "HistoryCardListSkeleton")).toHaveLength(
      0,
    );
    await act(async () => renderer.unmount());
  });
});

describe("History tab 骨架照稿（SIGLA-827）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("恰好 7 个 tab，顺序与文案照稿，无 Chase", async () => {
    const renderer = await renderHistory();
    const tabs = hostWith(renderer.container, "LineTabs");
    const options = tabs.props.options as ReadonlyArray<{ value: string; label: string }>;

    expect(options.map((option) => option.label)).toEqual([
      "Open Orders",
      "TWAP",
      "Order History",
      "Trade History",
      "Funding History",
      "Interest",
      "Deposits & Withdrawals",
    ]);
    expect(options.some((option) => option.value === "chase" || option.label === "Chase")).toBe(
      false,
    );
    // 底边线贯穿全宽，文字随内容留 16pt；不要再外包一层 px-gutter 把线裁短。
    expect(tabs.props.gutter).toBe(true);
    // 导航栏和 tab 之间留一档页边距，文字不贴着返回键。
    expect(tabs.parent?.props.className).toContain("pt-gutter");
    await act(async () => renderer.unmount());
  });
});

/** 非资金费账本 wire（HL `userNonFundingLedgerUpdates`）：入金 / 账户间划转 / 提现各一条。 */
const DEPOSIT = { time: 3, hash: "0xd1", delta: { type: "deposit", usdc: "10" } };
const CLASS_TRANSFER = {
  time: 2,
  hash: "0x51",
  delta: { type: "accountClassTransfer", usdc: "5", toPerp: true },
};
const WITHDRAW = {
  time: 1,
  hash: "0xa1",
  delta: { type: "withdraw", usdc: "3", nonce: 1, fee: "1" },
};

function texts(renderer: { container: TestInstance }) {
  return renderer.container.queryAll((el) => el.type === "Text").map((el) => el.children.join(""));
}

describe("Deposits & Withdrawals 的 Action 筛选（SIGLA-833）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed.ledger = [];
    mocks.transferAction = "all";
  });

  /** 渲染出的转账卡按 Action 归类（行 id 由 time-hash-kind 拼成，按 Action 断言更直观）。 */
  function cards(renderer: { container: TestInstance }) {
    return renderer.container
      .queryAll((el) => el.type === "TransferCard")
      .map((el) => (el.props.row as { actionKind: string }).actionKind);
  }

  it("挂 transfers 表的筛选条，回写只落在 transfers 偏好上", async () => {
    mocks.transferAction = "transfer";
    const renderer = await renderHistory();
    await switchTab(renderer, "transfers");

    const filterBar = hostWith(renderer.container, "ActivityFilterBar");
    expect(filterBar.props.table).toBe("transfers");
    expect(filterBar.props.values).toEqual({ action: "transfer" });
    expect(filterBar.props.hasActiveFilters).toBe(true);

    const onChange = filterBar.props.onChange as (patch: { action: string }) => void;
    await act(async () => onChange({ action: "deposit" }));
    expect(mocks.updateTable).toHaveBeenCalledWith("transfers", { action: "deposit" });
    await act(async () => renderer.unmount());
  });

  it("只渲染命中 Action 的转账卡", async () => {
    seed.ledger = [DEPOSIT, CLASS_TRANSFER, WITHDRAW];
    mocks.transferAction = "transfer";
    const renderer = await renderHistory();
    await switchTab(renderer, "transfers");
    await settle();

    expect(cards(renderer)).toEqual(["transfer"]);
    await act(async () => renderer.unmount());
  });

  it("有转账但被 Action 筛没了：印 filtered-empty，清空只清 transfers", async () => {
    seed.ledger = [CLASS_TRANSFER];
    mocks.transferAction = "withdrawal";
    const renderer = await renderHistory();
    await switchTab(renderer, "transfers");
    await settle();

    const note = hostWith(renderer.container, "FilteredEmptyNote");
    expect(note.props.text).toBe("No transfers match these filters");
    expect(texts(renderer)).not.toContain("No transfer history");
    expect(cards(renderer)).toEqual([]);

    await act(async () => (note.props.onClear as () => void)());
    expect(mocks.clearFilters).toHaveBeenCalledWith("transfers");
    await act(async () => renderer.unmount());
  });

  it("账户本来零转账：印空历史，不冒充 filtered-empty——即使 Action 已设置", async () => {
    mocks.transferAction = "deposit";
    const renderer = await renderHistory();
    await switchTab(renderer, "transfers");

    expect(renderer.container.queryAll((el) => el.type === "FilteredEmptyNote")).toHaveLength(0);
    expect(texts(renderer)).toContain("No transfer history");
    await act(async () => renderer.unmount());
  });
});

describe("TWAP tab：pill 子 tab + Active 复用交易页卡与 Terminate（SIGLA-834）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed.twapStates = [];
    seed.twapHistory = [];
    seed.twapFills = [];
    mocks.twapFilter = { type: "all", side: "all", market: "all" };
  });

  function subTabs(renderer: { container: TestInstance }) {
    return renderer.container
      .queryAll((el) => el.type === "Pressable" && el.props.accessibilityRole === "tab")
      .map((el) => ({
        testID: el.props.testID as string,
        selected: (el.props.accessibilityState as { selected: boolean }).selected,
        label: el.queryAll((child) => child.type === "Text")[0]?.children.join(""),
      }));
  }

  it("pill 子 tab：Active (n) / History / Fill History，默认选中 Active", async () => {
    seed.twapStates = [twapActive(1, "BTC", "buy"), twapActive(2, "ETH", "sell")];
    const renderer = await renderHistory();
    await switchTab(renderer, "twap");

    expect(subTabs(renderer)).toEqual([
      { testID: "history-twap-sub-active", selected: true, label: "Active (2)" },
      { testID: "history-twap-sub-history", selected: false, label: "History" },
      { testID: "history-twap-sub-fills", selected: false, label: "Fill History" },
    ]);
    await act(async () => renderer.unmount());
  });

  it("无活跃 TWAP 时 Active 不印括号计数，并印空态", async () => {
    const renderer = await renderHistory();
    await switchTab(renderer, "twap");

    expect(subTabs(renderer)[0]?.label).toBe("Active");
    expect(
      renderer.container.queryAll((el) => el.type === "Text").map((el) => el.children.join("")),
    ).toContain("No active TWAP orders");
    await act(async () => renderer.unmount());
  });

  it("Active 行是交易页同一张 TwapCardRow，带 Terminate 动作工厂与本屏撤单反馈", async () => {
    seed.twapStates = [twapActive(7, "BTC", "buy")];
    const renderer = await renderHistory();
    await switchTab(renderer, "twap");
    await settle();

    const row = hostWith(renderer.container, "TwapCardRow");
    // 卡拿到的是原始母单与已解析的 perp 市场（同交易页 TWAP 卡）。
    expect(row.props.twap).toMatchObject({ twapId: 7, coin: "BTC", isBuy: true });
    expect(row.props.market).toMatchObject({ kind: "perp", market: { coin: "BTC" } });
    expect(row.props.terminateActionFor).toBe(mocks.terminateActionFor);
    expect(row.props.feedback).toBe(mocks.cancelFeedback);
    expect(row.props.last).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("切到 History / Fill History 后选中态跟着走", async () => {
    const renderer = await renderHistory();
    await switchTab(renderer, "twap");

    const fills = renderer.container.queryAll(
      (el) => el.type === "Pressable" && el.props.testID === "history-twap-sub-fills",
    )[0];
    await act(async () => (fills?.props.onPress as () => void)());

    expect(subTabs(renderer).map((tab) => tab.selected)).toEqual([false, false, true]);
    await act(async () => renderer.unmount());
  });
});

const TWAP_START = 1_770_000_000_000;

/** 运行中 TWAP 母单 DTO（`twapStates`）。 */
function twapActive(twapId: number, coin: string, side: "buy" | "sell"): TwapActiveDto {
  return {
    twapId,
    state: {
      coin,
      side,
      sz: "1",
      executedSz: "0",
      executedNtl: "0",
      minutes: 30,
      randomize: false,
      reduceOnly: false,
      timestamp: TWAP_START,
    },
  };
}

/** TWAP 历史事件 DTO（`twapHistory`，已结束）。 */
function twapHistoryEntry(twapId: number, coin: string, side: "buy" | "sell"): TwapHistoryDto {
  return {
    time: TWAP_START,
    status: "finished",
    twapId,
    state: twapActive(twapId, coin, side).state,
  };
}

/** TWAP 子单成交 DTO（`userTwapSliceFills` 的 `.fill`）。 */
function twapFill(tid: number, coin: string, side: "buy" | "sell"): UserFillDto {
  return {
    oid: tid,
    tid,
    coin,
    side,
    px: "100",
    sz: "0.1",
    timestamp: TWAP_START + tid,
    fee: "0.01",
    closedPnl: "0",
    hash: "0x0",
  };
}

describe("TWAP 三子表的 Market / Type / Side 筛选（SIGLA-835）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed.twapStates = [];
    seed.twapHistory = [];
    seed.twapFills = [];
    mocks.twapFilter = { type: "all", side: "all", market: "all" };
    seed.activePerpCoin = undefined;
  });

  async function openSub(renderer: { container: TestInstance }, sub: "history" | "fills") {
    const [tab] = renderer.container.queryAll(
      (el) => el.props.testID === `history-twap-sub-${sub}`,
    );
    await act(async () => (tab?.props.onPress as () => void)());
  }

  it("挂 twap 表的筛选条：Market 选项取三子表并集，回写只落在 twap 偏好上", async () => {
    // 「Active 市场」= 原生壳永续交易页当前市场（perps active coin）。
    seed.activePerpCoin = "BTC";
    mocks.twapFilter = { type: "spot", side: "all", market: "all" };
    seed.twapStates = [twapActive(1, "BTC", "buy")];
    seed.twapHistory = [twapHistoryEntry(11, "PURR/USDC", "buy")];
    seed.twapFills = [twapFill(21, "ETH", "sell")];
    const renderer = await renderHistory();
    await switchTab(renderer, "twap");
    await settle();

    const filterBar = hostWith(renderer.container, "ActivityFilterBar");
    expect(filterBar.props.table).toBe("twap");
    expect(filterBar.props.values).toEqual({ type: "spot", side: "all", market: "all" });
    expect(filterBar.props.hasActiveFilters).toBe(true);
    expect(filterBar.props.hasActiveMarket).toBe(true);
    expect(
      (filterBar.props.marketOptions as ReadonlyArray<{ value: string }>).map((o) => o.value),
    ).toEqual(["market:perp:BTC", "market:perp:ETH", "market:spot:PURR/USDC"]);

    await act(async () =>
      (filterBar.props.onChange as (patch: { side: string }) => void)({ side: "sell" }),
    );
    expect(mocks.updateTable).toHaveBeenCalledWith("twap", { side: "sell" });
    await act(async () => renderer.unmount());
  });

  it("三子表都只渲染命中的行；Active (n) 照稿取未筛选计数", async () => {
    mocks.twapFilter = { type: "all", side: "sell", market: "all" };
    seed.twapStates = [twapActive(1, "BTC", "buy"), twapActive(2, "ETH", "sell")];
    seed.twapHistory = [twapHistoryEntry(11, "BTC", "buy"), twapHistoryEntry(12, "ETH", "sell")];
    seed.twapFills = [twapFill(21, "BTC", "buy"), twapFill(22, "ETH", "sell")];
    const renderer = await renderHistory();
    await switchTab(renderer, "twap");
    await settle();

    expect(
      renderer.container
        .queryAll((el) => el.type === "TwapCardRow")
        .map((el) => (el.props.twap as { twapId: number }).twapId),
    ).toEqual([2]);
    expect(texts(renderer)).toContain("Active (2)");

    // 行按筛选身份（市场 + 方向）断言：真投影的行 id 由 twapId / tid 等拼成。
    const rowKeys = (type: string) =>
      renderer.container
        .queryAll((el) => el.type === type)
        .map((el) => {
          const row = el.props.row as { marketKey: string; side: string };
          return `${row.marketKey} ${row.side}`;
        });
    await openSub(renderer, "history");
    expect(rowKeys("TwapHistoryCard")).toEqual(["perp:ETH sell"]);
    await openSub(renderer, "fills");
    expect(rowKeys("TradeCard")).toEqual(["perp:ETH sell"]);
    await act(async () => renderer.unmount());
  });

  it("有记录但被筛没了：印 filtered-empty，清空只清 twap", async () => {
    mocks.twapFilter = { type: "spot", side: "all", market: "all" };
    seed.twapStates = [twapActive(1, "BTC", "buy")];
    seed.twapHistory = [twapHistoryEntry(11, "BTC", "buy")];
    const renderer = await renderHistory();
    await switchTab(renderer, "twap");
    await settle();

    const note = hostWith(renderer.container, "FilteredEmptyNote");
    expect(note.props.text).toBe("No TWAP records match these filters");
    expect(texts(renderer)).not.toContain("No active TWAP orders");
    await act(async () => (note.props.onClear as () => void)());
    expect(mocks.clearFilters).toHaveBeenCalledWith("twap");

    await openSub(renderer, "history");
    expect(hostWith(renderer.container, "FilteredEmptyNote").props.text).toBe(
      "No TWAP records match these filters",
    );
    await act(async () => renderer.unmount());
  });

  it("子表本来零记录：印各自空态，不冒充 filtered-empty——即使筛选已设置", async () => {
    mocks.twapFilter = { type: "perps", side: "buy", market: "all" };
    const renderer = await renderHistory();
    await switchTab(renderer, "twap");

    expect(renderer.container.queryAll((el) => el.type === "FilteredEmptyNote")).toHaveLength(0);
    expect(texts(renderer)).toContain("No active TWAP orders");

    await openSub(renderer, "history");
    expect(texts(renderer)).toContain("No TWAP history");
    await openSub(renderer, "fills");
    expect(texts(renderer)).toContain("No TWAP fills");
    await act(async () => renderer.unmount());
  });
});
