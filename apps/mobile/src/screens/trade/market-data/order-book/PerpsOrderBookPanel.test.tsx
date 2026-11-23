import { act, createElement, type ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import {
  perpsRuntimeSlot,
  type AssetCtx,
  type OrderFields,
  type PerpsBbo,
  type PerpsOrderTicketIntent,
} from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, type TestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { DEFAULT_NUMBER_FORMAT, numberFormatConfig, type Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";
import { setOrderSizeUnit } from "@sigla/trade-settings";

import { BOOK_ROW_HEIGHT } from "./orderBookDepth";
import { PerpsOrderBookPanel } from "./PerpsOrderBookPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** 下单卡基线高实测值（SIGLA-591）：盘口列高，档数由列内档位槽的实测高推导（见 layoutSlot）。 */
const COLUMN_BUDGET = 503.3;

/**
 * 模拟布局引擎：盘口列定高后 ask 档位槽上报实测高（test-renderer 不跑布局）。槽高
 * 8 行 + 5pt → 每侧 8 档。首帧槽高未知走占位，占位按契约挂着同一个测量回调。
 */
function layoutSlot(renderer: ReturnType<typeof createRoot>, height = BOOK_ROW_HEIGHT * 8 + 5) {
  const slot = renderer.container.queryAll(
    (element) =>
      element.props.testID === "trade-order-book-slot-ask" ||
      (typeof element.props.testID === "string" &&
        ["order-book-placeholder", "order-book-empty", "order-book-switching-grouping"].includes(
          element.props.testID,
        ) &&
        element.props.onLayout !== undefined),
  )[0];
  if (slot === undefined) throw new Error("Missing ask slot");
  act(() => slot.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 152, height } } }));
}

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn<(intent: PerpsOrderTicketIntent) => void>(),
  /** 会话 master 地址：真 `useMasterAddress` 经 `TestAccountProvider` 读它。 */
  master: "0x0000000000000000000000000000000000000001",
  /** 参考 mid（`activeAssetCtx.midPx`）：真 `useOrderBookPriceFormatterState` 读它；undefined = 未就绪。 */
  referenceMid: (_coin: string): string | undefined => undefined,
  /** 会话 master 名下挂单（HL `frontendOpenOrders` wire）；undefined = 读在路上（永不落定）。 */
  openOrders: (_user: string): ReadonlyArray<Record<string, unknown>> | undefined => [],
  /** 最近成交（`trades` 帧，按时间先后）：真 `useLastPriceChange` 由它派生最新价与 tick 方向。 */
  trades: [] as ReadonlyArray<string>,
  /** HIP-3 `xyz` dex 的抵押 token index（主 dex 恒 0）：真 `usePerpCollateralTokenIndex` 读 multiverse。 */
  collateralIndex: undefined as number | undefined,
  /** 本用例首个盘口（经 fake runtime 真推 `l2` 帧）；null = 一帧不推。 */
  book: null as BookSpec | null,
  // 抵押币符号经真 `useSpotMarkets` 读 spot 元数据：fake runtime 按本字段摆 tokens。
  spotTokens: [] as SpotTokenMetadata[],
  ticketFields: {
    mark: "100.5",
    mid: "100",
    bbo: undefined,
    bookPrefillDisabled: false,
  } as {
    mark: string;
    mid: string | undefined;
    bbo: PerpsBbo | undefined;
    bookPrefillDisabled: boolean;
  },
}));

vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
}));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@expo/vector-icons", () => ({
  Ionicons: "Ionicons",
}));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: unknown }) => children,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ message }: { message?: string }) => message ?? null,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));

/** spot token 元数据摆设（抵押币符号只读 index / displayName）。 */
function spotToken(index: number, name: string): SpotTokenMetadata {
  return {
    name,
    displayName: name,
    index,
    tokenId: name,
    szDecimals: 2,
    weiDecimals: 6,
    evmContract: null,
    isHyperEvmNative: false,
  };
}

let queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
/** 本用例的 fake perps runtime（首次渲染时按当下摆设建，同用例内重挂复用）。 */
let perps: TestPerpsRuntime | undefined;

function midCtx(midPx: string): AssetCtx {
  return {
    dayNtlVlm: "0",
    funding: "0",
    openInterest: "0",
    prevDayPx: midPx,
    markPx: midPx,
    midPx,
    oraclePx: midPx,
    premium: null,
  };
}

/** perp universe + 参考 mid + 挂单 + 成交流：盘口面板读到的 perps 数据全由它真推。 */
function perpsRuntime(): TestPerpsRuntime {
  if (perps !== undefined) return perps;
  const markets = [market, ethMarket, solMarket, hip3Market, otherMarket];
  const assetCtxs: Record<string, AssetCtx> = {};
  for (const { coin } of markets) {
    const mid = mocks.referenceMid(coin);
    if (mid !== undefined) assetCtxs[coin] = midCtx(mid);
  }
  perps = createTestPerpsRuntime({
    markets: markets.map(({ coin, szDecimals, perpDex }) => ({ coin, szDecimals, perpDex })),
    collateralTokens: mocks.collateralIndex === undefined ? {} : { xyz: mocks.collateralIndex },
    assetCtxs,
    info: {
      // 挂单首读走 HTTP；未落定 = 永不 resolve（同原先 isSuccess:false）。
      frontendOpenOrders: ({ user }: { user: string }) =>
        mocks.openOrders(user) ?? new Promise(() => undefined),
    },
  });
  return perps;
}

/** 真 spot / perps hook 跑在 fake runtime 上：每次 render（含同 root 重渲）都包同一套 provider。 */
function withSpot(element: ReactElement): ReactElement {
  const perpsFake = perpsRuntime();
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ tokens: mocks.spotTokens })),
          bindRuntime(perpsRuntimeSlot, perpsFake),
        ]}
      >
        <TestAccountProvider account={mocks.master as Address}>{element}</TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 等 spot 元数据（React Query + fake info）落定。 */
async function flushSpotMetadata(): Promise<void> {
  // React Query 的 queryFn 回调与通知各隔一拍 setTimeout，多冲几拍保证落定。
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}
vi.mock("../../PerpsOrderTicketContext", () => ({
  usePerpsOrderTicketContext: () => ({
    display: {
      getSnapshot: () => ({ fields: mocks.ticketFields }),
      subscribe: () => () => undefined,
    },
    dispatch: mocks.dispatch,
  }),
}));
// 档位详情 body 用宿主桩：面板自持的原生 sheet（替身）呈现后，从树里读它收到的 props。
vi.mock("./OrderBookLevelDetailSheet", () => ({
  OrderBookLevelDetailSheet: "OrderBookLevelDetailSheet",
}));
vi.mock("./TradeFundingStrip", () => ({
  TradeFundingStrip: ({ coin }: { coin: string }) =>
    createElement("View", { testID: `trade-funding-strip-${coin}` }),
}));
vi.mock("../../OrderBookGroupingSelector", () => ({
  OrderBookGroupingSelector: () => null,
  // 骨架长什么样归 OrderBookGroupingSelector 自己测；这里只要「出没出骨架」。
  OrderBookStatePlaceholder: ({
    metrics,
  }: {
    metrics?: { onSlotLayout: (event: unknown) => void };
  }) =>
    createElement("View", { testID: "order-book-placeholder", onLayout: metrics?.onSlotLayout }),
}));
const market = new PerpMarket({
  coin: "TEST",
  assetIndex: 0,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});
const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});
const solMarket = new PerpMarket({
  coin: "SOL",
  assetIndex: 2,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});
const hip3Market = new PerpMarket({
  coin: "xyz:TEST",
  assetIndex: 110000,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
  perpDex: "xyz",
});
const otherMarket = new PerpMarket({
  coin: "OTHER",
  assetIndex: 3,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});
const snapshot = {
  coin: "TEST",
  time: 1,
  bids: [
    { px: "100", sz: "0" },
    { px: "99", sz: "5" },
    { px: "98", sz: "5" },
  ],
  asks: [
    { px: "101", sz: "2" },
    { px: "102", sz: "8" },
  ],
};

const ethGroupedSnapshot = {
  coin: "ETH",
  time: 2,
  bids: [
    { px: "2300", sz: "3.7441" },
    { px: "2200", sz: "1" },
  ],
  asks: [
    { px: "2300", sz: "2" },
    { px: "2400", sz: "1" },
  ],
};

const ethCoarseGroupedSnapshot = {
  coin: "ETH",
  time: 3,
  bids: [{ px: "2400", sz: "3" }],
  asks: [{ px: "2500", sz: "2" }],
};

/** 挂单摆设：按 entity 字段写，转成 HL `frontendOpenOrders` wire（fake runtime 经真 mapper 解码）。 */
function order(overrides: Partial<OrderFields> = {}): Record<string, unknown> {
  const fields: OrderFields = {
    oid: 1,
    coin: "TEST",
    side: "buy",
    limitPrice: "99",
    size: "1",
    originalSize: "1",
    timestamp: 1,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  };
  return {
    oid: fields.oid,
    coin: fields.coin,
    side: fields.side === "buy" ? "B" : "A",
    limitPx: fields.limitPrice,
    sz: fields.size,
    origSz: fields.originalSize,
    timestamp: fields.timestamp,
    reduceOnly: fields.reduceOnly,
    orderType: fields.orderType,
    triggerCondition: fields.triggerCondition,
    triggerPx: fields.triggerPrice,
    tif: fields.tif,
    isPositionTpsl: fields.isPositionTpsl,
    isTrigger: fields.triggerCondition !== "N/A",
    children: [],
  };
}

interface BookSnapshot {
  readonly bids: ReadonlyArray<{ readonly px: string; readonly sz: string }>;
  readonly asks: ReadonlyArray<{ readonly px: string; readonly sz: string }>;
}

/**
 * 一份盘口摆设：`grouping` 是 HL 分组 descriptor（数值步长由内核按最优买价投影：
 * ETH≈2300 时 full（档位表里记作 sig:5:m:1）=0.1、sig:5:m:2=0.2、sig:5:m:5=0.5、sig:4=1、sig:3=10、sig:2=100；
 * TEST≈100 时 sig:3=1、sig:2=10；SOL≈76 时 sig:2=1）。`pending` = 已选新档、首帧未到（切档在途）。
 */
interface BookSpec {
  readonly grouping: string;
  readonly snapshot: BookSnapshot;
  readonly pending?: string;
}

function readyBook(grouping = "sig:3", currentSnapshot: BookSnapshot = snapshot): BookSpec {
  return { grouping, snapshot: currentSnapshot };
}

/** 切档位在途：旧快照还在，但壳不得按新档位画它。 */
function switchingBook(currentSnapshot: BookSnapshot = snapshot): BookSpec {
  return { ...readyBook("sig:3", currentSnapshot), pending: "sig:4" };
}

let bookTime = 0;

/** 冲掉订阅建立、React Query 通知与 rAF 合帧（真时钟，等过几帧）。 */
async function flush(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  }
}

/**
 * 经 fake SDK 的 raw `l2` channel 推一帧盘口快照；目标分组与当前不同则先经盘口真 `select` 切档
 * （首帧之前没有可选档：先按当前档推一帧拿到档位表，再切）。
 */
async function showBook(target: PerpMarket, spec: BookSpec): Promise<void> {
  const runtime = perpsRuntime();
  const book = runtime.orderBooks.forMarket(target);
  const push = async () => {
    bookTime += 1;
    await act(async () =>
      runtime.sdk.pushRaw("l2", {
        s: {
          coin: target.coin,
          time: bookTime,
          levels: [spec.snapshot.bids, spec.snapshot.asks],
        },
      }),
    );
    await flush();
  };
  const select = async (optionId: string) => {
    await act(async () => book.getState().select(optionId));
    await flush();
  };
  if (book.getState().status === "empty") await push();
  if (book.getState().selectedOptionId !== spec.grouping) {
    await select(spec.grouping);
    await push();
  } else await push();
  if (spec.pending !== undefined) await select(spec.pending);
}

/** 推一帧当前 master 的挂单（WS `openOrders`，全 dex 聚合）。 */
async function pushOpenOrders(
  master: string,
  orders: ReadonlyArray<Record<string, unknown>>,
): Promise<void> {
  await act(async () =>
    perpsRuntime().sdk.push("openOrders", { user: master, dex: "ALL_DEXS" }, { orders }),
  );
  await flush();
}

/** 换市场 / 换会话后同 root 重渲，再按摆设推该市场的盘口。 */
async function rerender(
  renderer: ReturnType<typeof createRoot>,
  target: PerpMarket,
  spec: BookSpec | null = null,
): Promise<void> {
  await act(async () =>
    renderer.render(
      withSpot(<PerpsOrderBookPanel market={target} availableHeight={COLUMN_BUDGET} />),
    ),
  );
  await flush();
  if (spec !== null) await showBook(target, spec);
}

function detailInstances(renderer: ReturnType<typeof createRoot>): TestInstance[] {
  return renderer.container.queryAll((element) => element.type === "OrderBookLevelDetailSheet");
}

/** 当前呈现中的档位详情 body（恰好一只）。 */
function openedDetails(renderer: ReturnType<typeof createRoot>): TestInstance {
  const instances = detailInstances(renderer);
  expect(instances).toHaveLength(1);
  const [instance] = instances;
  if (instance === undefined) throw new Error("Level details sheet is not presented");
  return instance;
}

async function renderPanel(selectedMarket = market) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const runtime = perpsRuntime();
  act(() =>
    renderer.render(
      withSpot(<PerpsOrderBookPanel market={selectedMarket} availableHeight={COLUMN_BUDGET} />),
    ),
  );
  await flushSpotMetadata();
  await flush();
  // 成交流（最新价 + tick 方向）：订阅建立后推一帧。
  if (mocks.trades.length > 0) {
    const trades = mocks.trades.map((px, index) => ({
      coin: selectedMarket.coin,
      side: "B",
      px,
      sz: "1",
      time: index + 1,
      hash: `0x${String(index)}`,
      tid: index + 1,
    }));
    await act(async () => runtime.sdk.push("trades", { coin: selectedMarket.coin }, trades));
    await flush();
  }
  layoutSlot(renderer);
  if (mocks.book !== null) await showBook(selectedMarket, mocks.book);
  return renderer;
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function textContent(element: TestInstance): string {
  return element.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

function visiblePrices(container: TestInstance): string[] {
  return container
    .queryAll((element) => String(element.props.testID ?? "").startsWith("trade-order-book-price-"))
    .map(textContent);
}

describe("PerpsOrderBookPanel 深度条与档位点击", () => {
  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mocks.dispatch.mockReset();
    mocks.master = "0x0000000000000000000000000000000000000001";
    perps = undefined;
    mocks.openOrders = () => [];
    mocks.book = readyBook();
    mocks.trades = [];
    mocks.referenceMid = (coin) => (coin === "SOL" ? "76.713" : "2300");
    // 主 dex 抵押币恒 index 0 → spot tokens[0].name === "USDC"（SIGLA-706）。
    mocks.collateralIndex = undefined;
    mocks.spotTokens = [spotToken(0, "USDC")];
    mocks.ticketFields.mark = "100.5";
    mocks.ticketFields.mid = "100";
    mocks.ticketFields.bbo = {
      bid: new BigNumber("99.9"),
      ask: new BigNumber("100.1"),
    };
    setOrderSizeUnit("base");
  });

  it("HIP-3 盘口与详情用 base 单位，funding 仍用 canonical dex:coin 订阅", async () => {
    const renderer = await renderPanel(hip3Market);

    expect(getByTestId(renderer.container, "trade-funding-strip-xyz:TEST")).toBeDefined();
    expect(getByTestId(renderer.container, "trade-order-book-unit-label").children).toEqual([
      "TEST",
    ]);
    await act(async () =>
      getByTestId(renderer.container, "trade-order-book-size-bid-99").props.onLongPress(),
    );
    expect(openedDetails(renderer).props.baseCoin).toBe("TEST");

    await act(async () => renderer.unmount());
  });

  it("粗分组档仍按 grouped 渲染，中缝最新价取成交流、基点价差只取独立 BBO 而非 Mark 或档位", async () => {
    mocks.book = readyBook("sig:2", ethCoarseGroupedSnapshot);
    mocks.ticketFields.mark = "2401.2";
    mocks.ticketFields.mid = "2402.3";
    mocks.ticketFields.bbo = {
      bid: new BigNumber("2446.5"),
      ask: new BigNumber("2446.6"),
    };
    // 上一笔 2446.5 → 最新 2446.7：tick 向上。
    mocks.trades = ["2446.5", "2446.7"];

    const renderer = await renderPanel(ethMarket);

    expect(visiblePrices(renderer.container)).toEqual(["2,500.0", "2,400.0"]);
    const last = getByTestId(renderer.container, "trade-order-book-last");
    expect(textContent(last)).toBe("2,446.7");
    expect(String(last.props.className)).toContain("text-long");
    expect(textContent(getByTestId(renderer.container, "trade-order-book-spread-bps"))).toBe(
      "0.4 bps",
    );
    // Mid 退为内部输入，不再上屏。
    expect(
      renderer.container.queryAll((element) => element.props.testID === "trade-order-book-mid"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("价格与数量两列都按数字格式偏好出分隔符（SIGLA-1084）", async () => {
    mocks.book = readyBook("sig:2", ethCoarseGroupedSnapshot);
    numberFormatConfig.set("1.234,56");
    try {
      const renderer = await renderPanel(ethMarket);
      expect(visiblePrices(renderer.container)).toEqual(["2.500,0", "2.400,0"]);
      const sizes = renderer.container
        .queryAll((e) => String(e.props.testID ?? "").startsWith("trade-order-book-size-"))
        .map(textContent);
      expect(sizes).toEqual(["2,0000", "3,0000"]);
      await act(async () => renderer.unmount());
    } finally {
      numberFormatConfig.set(DEFAULT_NUMBER_FORMAT);
    }
  });

  it("grouping 往返只替换可视档，BBO 不变时中缝指标保持不变", async () => {
    mocks.ticketFields.bbo = {
      bid: new BigNumber("2446.5"),
      ask: new BigNumber("2446.6"),
    };
    mocks.trades = ["2446.5"];
    mocks.book = readyBook("sig:5:m:1", {
      bids: [{ px: "2446.5", sz: "3" }],
      asks: [{ px: "2446.6", sz: "2" }],
    });
    const renderer = await renderPanel(ethMarket);
    const expectedMetrics = ["2,446.5", "0.4 bps"];
    const visibleMetrics = () => [
      textContent(getByTestId(renderer.container, "trade-order-book-last")),
      textContent(getByTestId(renderer.container, "trade-order-book-spread-bps")),
    ];

    expect(visiblePrices(renderer.container)).toEqual(["2,446.6", "2,446.5"]);
    expect(visibleMetrics()).toEqual(expectedMetrics);

    await showBook(ethMarket, readyBook("sig:2", ethCoarseGroupedSnapshot));
    expect(visiblePrices(renderer.container)).toEqual(["2,500.0", "2,400.0"]);
    expect(visibleMetrics()).toEqual(expectedMetrics);

    await showBook(
      ethMarket,
      readyBook("sig:5:m:1", {
        bids: [{ px: "2446.5", sz: "4" }],
        asks: [{ px: "2446.6", sz: "1" }],
      }),
    );
    expect(visiblePrices(renderer.container)).toEqual(["2,446.6", "2,446.5"]);
    expect(visibleMetrics()).toEqual(expectedMetrics);

    await act(async () => renderer.unmount());
  });

  it("BBO 可独立更新基点价差，grouped snapshot 无需同步", async () => {
    mocks.book = readyBook("sig:2", ethCoarseGroupedSnapshot);
    mocks.ticketFields.bbo = {
      bid: new BigNumber("2446.5"),
      ask: new BigNumber("2446.6"),
    };
    const renderer = await renderPanel(ethMarket);

    mocks.ticketFields.bbo = {
      bid: new BigNumber("2446.4"),
      ask: new BigNumber("2446.6"),
    };
    await rerender(renderer, ethMarket);

    expect(visiblePrices(renderer.container)).toEqual(["2,500.0", "2,400.0"]);
    expect(textContent(getByTestId(renderer.container, "trade-order-book-spread-bps"))).toBe(
      "0.8 bps",
    );

    await act(async () => renderer.unmount());
  });

  it("BBO 缺任一侧、成交流未就绪时中缝显式 unavailable，不回退 grouped 档", async () => {
    mocks.book = readyBook("sig:2", ethCoarseGroupedSnapshot);
    mocks.ticketFields.bbo = { bid: new BigNumber("2446.5"), ask: undefined };
    const renderer = await renderPanel(ethMarket);

    expect(visiblePrices(renderer.container)).toEqual(["2,500.0", "2,400.0"]);
    expect(textContent(getByTestId(renderer.container, "trade-order-book-last"))).toBe("—");
    expect(textContent(getByTestId(renderer.container, "trade-order-book-spread-bps"))).toBe("—");

    await act(async () => renderer.unmount());
  });

  it.each([
    ["0.1", "sig:5:m:1"],
    ["0.2", "sig:5:m:2"],
    ["0.5", "sig:5:m:5"],
    ["1", "sig:4"],
    ["10", "sig:3"],
    ["100", "sig:2"],
  ])("ETH grouping=%s 的 bid/ask 价格按 market 展示精度补尾零", async (_step, grouping) => {
    mocks.book = readyBook(grouping, ethGroupedSnapshot);
    const renderer = await renderPanel(ethMarket);
    expect(visiblePrices(renderer.container)).toEqual(["2,400.0", "2,300.0", "2,300.0", "2,200.0"]);
    await act(async () => renderer.unmount());
  });

  it("switching→ready 与换市场后的首个可见 snapshot 直接使用各自 market 精度", async () => {
    mocks.book = switchingBook(ethGroupedSnapshot);
    const renderer = await renderPanel(ethMarket);
    expect(
      renderer.container.queryAll((element) =>
        String(element.props.testID ?? "").startsWith("trade-order-book-price-"),
      ),
    ).toHaveLength(0);
    await showBook(ethMarket, readyBook("sig:2", ethGroupedSnapshot));
    expect(visiblePrices(renderer.container)).toEqual(["2,400.0", "2,300.0", "2,300.0", "2,200.0"]);

    await rerender(
      renderer,
      solMarket,
      readyBook("sig:2", {
        bids: [{ px: "76", sz: "1" }],
        asks: [{ px: "77", sz: "1" }],
      }),
    );
    expect(visiblePrices(renderer.container)).toEqual(["77.000", "76.000"]);
    await act(async () => renderer.unmount());
  });

  it("reference price 未就绪时不发布使用回退精度的真实档位", async () => {
    mocks.referenceMid = () => undefined;
    mocks.book = readyBook("sig:2", ethGroupedSnapshot);
    const renderer = await renderPanel(ethMarket);
    expect(visiblePrices(renderer.container)).toEqual([]);
    expect(getByTestId(renderer.container, "order-book-placeholder")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("以受控偏好发布 base/quote 两单位并在重挂与跨 market 后保持", async () => {
    const renderer = await renderPanel();
    const unit = getByTestId(renderer.container, "trade-order-book-unit");
    expect(getByTestId(renderer.container, "trade-order-book-unit-label").children).toEqual([
      "TEST",
    ]);
    expect(textContent(getByTestId(renderer.container, "trade-order-book-size-bid-99"))).toBe(
      "5.00",
    );

    act(() => unit.props.onPress());
    expect(getByTestId(renderer.container, "trade-order-book-unit-label").children).toEqual([
      "USDC",
    ]);
    expect(textContent(getByTestId(renderer.container, "trade-order-book-size-bid-99"))).toBe(
      "495",
    );
    // 数量列是**该档量**：ask 102 显示 102×8 = 816，而不是累计的 1,018（SIGLA-593）。
    expect(textContent(getByTestId(renderer.container, "trade-order-book-size-ask-102"))).toBe(
      "816",
    );
    await act(async () => renderer.unmount());

    const remounted = await renderPanel(ethMarket);
    expect(getByTestId(remounted.container, "trade-order-book-unit-label").children).toEqual([
      "USDC",
    ]);
    await act(async () => remounted.unmount());
  });

  it("HIP-3 抵押币符号解析成功时恢复 quote 单位切换，计价币为解析出的符号", async () => {
    setOrderSizeUnit("quote");
    mocks.collateralIndex = 1452;
    mocks.spotTokens = [spotToken(0, "USDC"), spotToken(1452, "USDH")];
    const renderer = await renderPanel(hip3Market);

    // 单位可点：HIP-3 抵押币符号已解析（USDH），不再锁 base（SIGLA-595）。
    const unit = getByTestId(renderer.container, "trade-order-book-unit");
    expect(getByTestId(renderer.container, "trade-order-book-unit-label").children).toEqual([
      "USDH",
    ]);
    expect(textContent(getByTestId(renderer.container, "trade-order-book-size-bid-99"))).toBe(
      "495",
    );

    act(() => getByTestId(renderer.container, "trade-order-book-size-bid-99").props.onPress());
    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "takeBookLevel",
      level: {
        level: { px: "99", total: "5", totalQuote: "495" },
        side: "bid",
        column: "size",
        unit: "quote",
      },
    });

    // quote ↔ base 切换恢复：点一下单位钮回 base。
    act(() => unit.props.onPress());
    expect(getByTestId(renderer.container, "trade-order-book-unit-label").children).toEqual([
      "TEST",
    ]);
    await act(async () => renderer.unmount());
  });

  it("HIP-3 抵押币符号解析失败时锁 base 单位：单位不可点、计价币留白、不臆造 USDC", async () => {
    setOrderSizeUnit("quote");
    mocks.collateralIndex = 1452;
    mocks.spotTokens = [spotToken(0, "USDC")];
    const renderer = await renderPanel(hip3Market);

    // index 1452 在 spot tokens 查不到 → 不得臆造 USDC，降级锁 base（SIGLA-595）。
    expect(
      renderer.container.queryAll((element) => element.props.testID === "trade-order-book-unit"),
    ).toHaveLength(0);
    expect(getByTestId(renderer.container, "trade-order-book-unit-label").children).toEqual([
      "TEST",
    ]);
    expect(textContent(getByTestId(renderer.container, "trade-order-book-size-bid-99"))).toBe(
      "5.00",
    );

    act(() => getByTestId(renderer.container, "trade-order-book-size-bid-99").props.onPress());
    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "takeBookLevel",
      level: {
        level: { px: "99", total: "5", totalQuote: "495" },
        side: "bid",
        column: "size",
        unit: "base",
      },
    });
    expect(detailInstances(renderer)).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("长按档位行先打开四项详情，明确动作再发布 total intent；Distance 使用 mid 而非 mark", async () => {
    mocks.ticketFields.mark = "500";
    mocks.ticketFields.mid = "100";
    const renderer = await renderPanel();

    // Total 列在两列改版里没了，详情入口改成长按（SIGLA-593）。
    await act(async () =>
      getByTestId(renderer.container, "trade-order-book-size-bid-99").props.onLongPress(),
    );

    expect(mocks.dispatch).not.toHaveBeenCalled();
    const details = openedDetails(renderer) as unknown as {
      readonly props: {
        readonly averagePrice: string;
        readonly cumulativeBase: string;
        readonly cumulativeQuote: string;
        readonly distanceFromMid: string;
        readonly onFillTotal: () => void;
      };
    };
    expect(details.props).toMatchObject({
      averagePrice: "99.000",
      cumulativeBase: "5.00",
      cumulativeQuote: "495",
      distanceFromMid: "1.0000%",
    });
    await act(async () => details.props.onFillTotal());
    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "takeBookLevel",
      level: {
        level: { px: "99", total: "5", totalQuote: "495" },
        side: "bid",
        column: "total",
        unit: "base",
      },
    });
    await act(async () => renderer.unmount());
  });

  it("quote Size 直接发布同一投影的累计 base/quote，不在 View 重算", async () => {
    mocks.book = readyBook("sig:3", {
      bids: [
        { px: "100", sz: "1" },
        { px: "98", sz: "3" },
      ],
      asks: [],
    });
    setOrderSizeUnit("quote");
    const renderer = await renderPanel();

    act(() => getByTestId(renderer.container, "trade-order-book-size-bid-98").props.onPress());

    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "takeBookLevel",
      level: {
        level: { px: "98", total: "4", totalQuote: "394" },
        side: "bid",
        column: "size",
        unit: "quote",
      },
    });
    await act(async () => renderer.unmount());
  });

  it("quote 档从详情动作发布 total intent 与真实累计 quote", async () => {
    setOrderSizeUnit("quote");
    const renderer = await renderPanel();

    await act(async () =>
      getByTestId(renderer.container, "trade-order-book-price-bid-99").props.onLongPress(),
    );
    const details = openedDetails(renderer) as unknown as {
      readonly props: { readonly onFillTotal: () => void };
    };
    await act(async () => details.props.onFillTotal());

    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "takeBookLevel",
      level: {
        level: { px: "99", total: "5", totalQuote: "495" },
        side: "bid",
        column: "total",
        unit: "quote",
      },
    });
    await act(async () => renderer.unmount());
  });

  it("Price、Size 两个入口均有独立 accessible label 与详情 hint", async () => {
    const renderer = await renderPanel();

    for (const column of ["price", "size"] as const) {
      const cell = getByTestId(renderer.container, `trade-order-book-${column}-bid-99`);
      expect(cell.props.accessibilityRole).toBe("button");
      expect(cell.props.accessibilityLabel).toEqual(expect.any(String));
      expect(cell.props.accessibilityLabel).not.toBe("");
      // 长按开详情是隐性手势，必须由 a11y hint 讲出来。
      expect(cell.props.accessibilityHint).toEqual(expect.any(String));
    }

    await act(async () => renderer.unmount());
  });

  it("权威 mid 未就绪时详情 Distance 显示占位且其余累计值仍可读", async () => {
    mocks.ticketFields.mid = undefined;
    const renderer = await renderPanel();

    await act(async () =>
      getByTestId(renderer.container, "trade-order-book-size-ask-102").props.onLongPress(),
    );

    const details = openedDetails(renderer) as unknown as {
      readonly props: { readonly distanceFromMid: string; readonly averagePrice: string };
    };
    expect(details.props.distanceFromMid).toBe("—");
    expect(details.props.averagePrice).toBe("101.80");
    expect(mocks.dispatch).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("仅在当前 side/grouped level 渲染一个自己的挂单 marker", async () => {
    mocks.book = readyBook("sig:2", ethGroupedSnapshot);
    mocks.openOrders = () => [
      order({ oid: 1, coin: "ETH", limitPrice: "2300" }),
      order({ oid: 2, coin: "ETH", limitPrice: "2399" }),
      order({ oid: 3, coin: "ETH", side: "sell", limitPrice: "2300", size: "0" }),
      order({ oid: 4, coin: "BTC", limitPrice: "2300" }),
      order({
        oid: 5,
        coin: "ETH",
        limitPrice: "2300",
        triggerCondition: "Price above 2400",
        triggerPrice: "2400",
      }),
    ];
    const renderer = await renderPanel(ethMarket);

    const markers = renderer.container.queryAll((element) =>
      String(element.props.testID ?? "").startsWith("trade-order-book-own-order-"),
    );
    expect(markers.map((marker) => marker.props.testID)).toEqual([
      "trade-order-book-own-order-bid-2300",
    ]);
    expect(
      getByTestId(renderer.container, "trade-order-book-price-bid-2300").props.accessibilityLabel,
    ).toBe("2,300.0, Your open order");
    expect(
      getByTestId(renderer.container, "trade-order-book-price-ask-2300").props.accessibilityLabel,
    ).toBe("2,300.0");

    await act(async () => renderer.unmount());
  });

  it("identity、market、grouping、openOrders 与盘口状态变化时从当前输入重算", async () => {
    const ownOrders = [order()];
    const master1 = "0x0000000000000000000000000000000000000001";
    const master2 = "0x0000000000000000000000000000000000000002";
    // master2 的挂单读永不落定（同原先 isSuccess:false）：换身份后旧账户的挂单不得沿用。
    mocks.openOrders = (user) => (user === master1 ? ownOrders : undefined);
    const renderer = await renderPanel();
    const markerTestID = "trade-order-book-own-order-bid-99";
    const markers = (testID: string) =>
      renderer.container.queryAll((element) => element.props.testID === testID);
    expect(markers(markerTestID)).toHaveLength(1);

    // openOrders 变化：WS 推新一帧挂单。
    await pushOpenOrders(master1, [order({ oid: 2, side: "sell", limitPrice: "100.1" })]);
    expect(markers(markerTestID)).toHaveLength(0);
    expect(markers("trade-order-book-own-order-ask-101")).toHaveLength(1);

    // grouping 变化：sig:2（TEST≈100 时步长 10），99 落进 90 档，不再标在 99。
    await pushOpenOrders(master1, ownOrders);
    expect(markers(markerTestID)).toHaveLength(1);
    await showBook(market, readyBook("sig:2"));
    expect(markers(markerTestID)).toHaveLength(0);

    // identity 变化：换到挂单未落定的 master2。
    await showBook(market, readyBook());
    mocks.master = master2;
    await rerender(renderer, market);
    expect(perpsRuntime().sdk.activeKeys()).toContain(`openOrders:ALL_DEXS:${master2}`);
    expect(markers(markerTestID)).toHaveLength(0);

    // market 变化：换到一帧盘口都没有的市场。
    mocks.master = master1;
    await rerender(renderer, otherMarket);
    expect(markers(markerTestID)).toHaveLength(0);

    // 盘口不可渲染（切档在途：旧快照还在、新档首帧未到）时一个 marker 都不画。
    await rerender(renderer, market);
    await act(async () => perpsRuntime().orderBooks.forMarket(market).getState().select("sig:4"));
    await flush();
    expect(
      renderer.container.queryAll((element) =>
        String(element.props.testID ?? "").startsWith("trade-order-book-own-order-"),
      ),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("ask/bid 行复用右锚背景，并保留 0%、中间比例、100%", async () => {
    const renderer = await renderPanel();
    const cases = [
      ["trade-order-book-depth-bid-100", "0%"],
      ["trade-order-book-depth-bid-99", "50%"],
      ["trade-order-book-depth-bid-98", "100%"],
      ["trade-order-book-depth-ask-101", "20%"],
      ["trade-order-book-depth-ask-102", "100%"],
    ] as const;

    for (const [testID, width] of cases) {
      const bar = getByTestId(renderer.container, testID);
      expect(bar.props.className).toContain("right-0");
      expect(bar.props.className).not.toContain("left-0");
      expect(bar.props.style.width).toBe(width);
    }

    await act(async () => renderer.unmount());
  });

  it("背景不截获 price/size 点击，仍以既有 payload 派发 takeBookLevel intent", async () => {
    mocks.openOrders = () => [order()];
    const renderer = await renderPanel();

    const marker = getByTestId(renderer.container, "trade-order-book-own-order-bid-99");
    expect(marker.props.pointerEvents).toBe("none");

    act(() => getByTestId(renderer.container, "trade-order-book-price-ask-101").props.onPress());
    act(() => getByTestId(renderer.container, "trade-order-book-size-bid-99").props.onPress());

    expect(mocks.dispatch.mock.calls.map(([intent]) => intent)).toEqual([
      {
        type: "takeBookLevel",
        level: {
          level: { px: "101", total: "2", totalQuote: "202" },
          side: "ask",
          column: "price",
          unit: "base",
        },
      },
      {
        type: "takeBookLevel",
        level: {
          level: { px: "99", total: "5", totalQuote: "495" },
          side: "bid",
          column: "size",
          unit: "base",
        },
      },
    ]);

    // 长按走详情 sheet，不直接派 intent。
    await act(async () =>
      getByTestId(renderer.container, "trade-order-book-size-bid-99").props.onLongPress(),
    );
    expect(mocks.dispatch).toHaveBeenCalledTimes(2);

    await act(async () => renderer.unmount());
  });
});
