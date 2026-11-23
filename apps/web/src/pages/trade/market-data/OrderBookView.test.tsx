import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render as renderUi } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type AssetCtx, type PerpsBbo } from "@sigla/perps";
import {
  activePerpMarketStore,
  createTestPerpsRuntime,
  PerpMarket,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";
import type { OrderBookPanelProps } from "@sigla/widgets";

import { OrderBook } from "./OrderBook";
import { OrderBookView } from "./OrderBookView";

// 盘口 quote 符号在壳内 join spot tokens（`usePerpsOrderBookQuote`）：真 `useSpotMarkets` 跑在 fake runtime 上，
// 主 dex 抵押币恒 index 0 → spot tokens[0].name === "USDC"（SIGLA-706）。
const USDC = { name: "USDC", displayName: "USDC", index: 0, tokenId: "USDC", szDecimals: 8 };
const spotRuntime = () =>
  createTestSpotRuntime({
    tokens: [{ ...USDC, weiDecimals: 6, evmContract: null, isHyperEvmNative: false }],
  });

const MASTER = "0x0000000000000000000000000000000000000001" satisfies Address;

const mocks = vi.hoisted(() => ({
  panel: vi.fn((_props: OrderBookPanelProps) => null),
  dispatch: vi.fn(),
  bbo: undefined as PerpsBbo | undefined,
  mid: undefined as string | undefined,
  setLayout: vi.fn(),
  selectSizeUnit: vi.fn(),
  openTrader: vi.fn(),
}));

vi.mock("../useMarketChatSlot", () => ({ useMarketChatSlot: () => null }));
vi.mock("@sigla/widgets", () => ({ OrderBookPanel: mocks.panel, OrderBookWidget: mocks.panel }));
vi.mock("@/platform/routing/useOpenTrader", () => ({
  useOpenTrader: () => mocks.openTrader,
  useTraderHref: () => (address: Address) => `/localized/traders/${address}`,
  useRecentTradeTraderLinks: () => ({
    getTraderHref: (address: Address) => `/localized/traders/${address}`,
    onOpenTrader: (address: Address) => {
      mocks.openTrader({ address });
    },
    formatTraderAddress: (address: Address) => address,
  }),
}));
vi.mock("../usePerpsOrderSizeUnit", () => ({
  usePerpsOrderSizeUnit: () => ({
    sizeUnit: "base",
    selectSizeUnit: mocks.selectSizeUnit,
  }),
}));
vi.mock("../PerpsOrderTicketContext", () => ({
  useOptionalPerpsOrderTicketContext: () => ({
    ticket: {
      display: {
        getSnapshot: () => ({ fields: { mid: mocks.mid, bbo: mocks.bbo } }),
        subscribe: () => () => undefined,
      },
      dispatch: mocks.dispatch,
    },
  }),
}));
vi.mock("@sigla/trade-settings", () => ({
  useMarketPanelLayout: () => "stacked",
  useMarketPanelTab: () => "orderbook",
  setMarketPanelTab: vi.fn(),
  useAnimateOrderBook: () => true,
  setMarketPanelLayout: mocks.setLayout,
}));

/**
 * perps 读面全走真 hook + fake runtime：活跃 coin 摆 `activePerpMarketStore`，universe = `seed.markets`，
 * 参考 mid（`activeAssetCtx.midPx`）摆 `seed.assetMid` / 迟到经 {@link pushAssetMid}，盘口经 raw `l2` 帧
 * （{@link showBook}），挂单首读走 `info.frontendOpenOrders`、之后经 WS `openOrders` 帧，成交首读走
 * `info.recentTrades`（返回 = ready / empty，reject = failed）。
 */
const seed = {
  markets: [] as Array<{ coin: string; szDecimals?: number; perpDex?: string }>,
  assetMid: undefined as string | undefined,
  openOrders: [] as ReadonlyArray<Record<string, unknown>>,
  recentTrades: vi.fn<(params: { coin: string }) => unknown>(),
};
let perps: TestPerpsRuntime | undefined;
let queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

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

function perpsRuntime(): TestPerpsRuntime {
  perps ??= createTestPerpsRuntime({
    markets: seed.markets,
    assetCtxs: Object.fromEntries(
      seed.assetMid === undefined
        ? []
        : seed.markets.map(({ coin }) => [coin, midCtx(seed.assetMid as string)]),
    ),
    info: {
      frontendOpenOrders: () => seed.openOrders,
      recentTrades: (params: { coin: string }) => seed.recentTrades(params),
    },
  });
  return perps;
}

function withRuntimes(ui: ReactElement): ReactElement {
  const runtime = perpsRuntime();
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(spotRuntimeSlot, spotRuntime()),
          bindRuntime(perpsRuntimeSlot, runtime),
        ]}
      >
        <TestAccountProvider account={MASTER}>{ui}</TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 冲掉订阅建立、React Query 通知与 rAF 合帧（真时钟）。 */
async function flush(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  }
}

async function render(ui: ReactElement) {
  const view = renderUi(withRuntimes(ui));
  await flush();
  return {
    ...view,
    rerender: async (next: ReactElement) => {
      view.rerender(withRuntimes(next));
      await flush();
    },
  };
}

interface BookSnapshot {
  readonly bids: ReadonlyArray<{ readonly px: string; readonly sz: string }>;
  readonly asks: ReadonlyArray<{ readonly px: string; readonly sz: string }>;
}

let bookTime = 0;

/**
 * 经 fake SDK 的 raw `l2` channel 推一帧盘口；`grouping` 是 HL 分组 descriptor（ETH≈2000 时内核投影：
 * sig:4 = 1、sig:3 = 10、sig:2 = 100）。目标分组与当前不同则先经盘口真 `select` 切档再推。
 */
async function showBook(target: PerpMarket, grouping: string, snapshot: BookSnapshot) {
  const runtime = perpsRuntime();
  const book = runtime.orderBooks.forMarket(target);
  const push = async () => {
    bookTime += 1;
    await act(async () =>
      runtime.sdk.pushRaw("l2", {
        s: { coin: target.coin, time: bookTime, levels: [snapshot.bids, snapshot.asks] },
      }),
    );
    await flush();
  };
  if (book.getState().status === "empty") await push();
  if (book.getState().selectedOptionId !== grouping) {
    await act(async () => book.getState().select(grouping));
    await flush();
  }
  await push();
  return book;
}

/** 参考 mid 迟到：推一帧 `activeAssetCtx`。 */
async function pushAssetMid(coin: string, mid: string): Promise<void> {
  await act(async () =>
    perpsRuntime().sdk.push("activeAssetCtx", { coin }, { coin, ctx: midCtx(mid) }),
  );
  await flush();
}

/** 推一帧当前 master 的挂单（WS `openOrders`，全 dex 聚合）。 */
async function pushOpenOrders(orders: ReadonlyArray<Record<string, unknown>>): Promise<void> {
  await act(async () =>
    perpsRuntime().sdk.push("openOrders", { user: MASTER, dex: "ALL_DEXS" }, { orders }),
  );
  await flush();
}

function lastPanelProps() {
  return mocks.panel.mock.calls.at(-1)?.[0];
}

/** universe 里的 ETH（fake runtime 按给出顺序编 assetIndex：首位 = 0）。 */
const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 0,
  szDecimals: 4,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

/** 挂单 wire（HL `frontendOpenOrders` 同形，fake runtime 经真 mapper 解码）。 */
function ethOrder(limitPrice: string, side: "buy" | "sell" = "buy"): Record<string, unknown> {
  return {
    oid: 1,
    coin: "ETH",
    side: side === "buy" ? "B" : "A",
    limitPx: limitPrice,
    sz: "1",
    origSz: "1",
    timestamp: 1,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPx: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    isTrigger: false,
    children: [],
  };
}

const ETH_BOOK: BookSnapshot = {
  bids: [{ px: "2000", sz: "2" }],
  asks: [{ px: "2100", sz: "3" }],
};

function tradeWire(
  price: string,
  parties: { readonly buyer?: Address; readonly seller?: Address } = {},
) {
  return {
    coin: "ETH",
    side: "B" as const,
    px: price,
    sz: "0.5",
    hash: `0x${"1".repeat(64)}`,
    time: 1,
    tid: 1,
    ...(parties.buyer === undefined ? {} : { users: [parties.buyer, parties.seller ?? ""] }),
  };
}

describe("OrderBookView grouping adapter", () => {
  beforeEach(() => {
    // 宽屏（>= 1440）才沿用存储版式；窄窗恒为 tab（useEffectiveMarketPanelLayout）。
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    perps = undefined;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    activePerpMarketStore.setState({ coin: "ETH", intent: "push" });
    seed.markets = [{ coin: "ETH", szDecimals: 4 }];
    seed.assetMid = "2534";
    seed.openOrders = [];
    // 默认首读永不 resolve = 成交 loading（同原先 tradesStatus "loading"）。
    seed.recentTrades.mockReset();
    seed.recentTrades.mockImplementation(() => new Promise(() => undefined));
    mocks.panel.mockClear();
    mocks.mid = "2534";
    mocks.setLayout.mockClear();
    mocks.selectSizeUnit.mockClear();
    mocks.bbo = undefined;
  });

  it.each([
    ["ETH", undefined, "ETH"],
    ["ez:ETH", "ez", "ETH"],
    ["xyz:TSLA", "xyz", "TSLA"],
  ] as const)("%s 首帧无 market 与就绪后使用同一 base 单位", async (coin, perpDex, expected) => {
    activePerpMarketStore.setState({ coin, intent: "push" });
    seed.markets = [{ coin, szDecimals: 4, ...(perpDex === undefined ? {} : { perpDex }) }];
    // universe 首读挂住 = 首帧无 market；放行后真 useActiveMarket 解析出 entity。
    const runtime = perpsRuntime();
    const loadUniverse = runtime.info.getPerpDexMultiverseDto.bind(runtime.info);
    let releaseUniverse = () => undefined as void;
    const universeGate = new Promise<void>((resolve) => {
      releaseUniverse = resolve;
    });
    runtime.info.getPerpDexMultiverseDto = () => universeGate.then(loadUniverse);
    const view = await render(<OrderBookView />);
    expect(lastPanelProps()?.market.baseCoin).toBe(expected);
    await act(async () => releaseUniverse());
    await flush();
    await view.rerender(<OrderBookView />);
    expect(lastPanelProps()?.market.baseCoin).toBe(expected);
    view.unmount();
    const market = new PerpMarket({
      coin,
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 20,
      onlyIsolated: false,
      isDelisted: false,
      ...(perpDex === undefined ? {} : { perpDex }),
    });
    await render(<OrderBook market={market} />);
    expect(lastPanelProps()?.market.baseCoin).toBe(expected);
  });

  it("空 coin 首帧无 market 时 base 单位为空串", async () => {
    // HL 无空 coin 市场：只验首帧（universe 不含它 ⇒ 真 useActiveMarket 恒 undefined）。
    activePerpMarketStore.setState({ coin: "", intent: "push" });
    await render(<OrderBookView />);
    expect(lastPanelProps()?.market.baseCoin).toBe("");
  });

  it("renders an unready disabled neutral control without stale levels", async () => {
    await render(<OrderBookView />);
    expect(lastPanelProps()).toMatchObject({
      asks: [],
      bids: [],
      grouping: { options: [], selectedOptionId: undefined, disabled: true },
      layout: "stacked",
      sizeUnit: "base",
    });
    lastPanelProps()?.onSizeUnitChange("quote");
    lastPanelProps()?.onLayoutChange("large");
    expect(mocks.selectSizeUnit).toHaveBeenCalledWith("quote");
    expect(mocks.setLayout).toHaveBeenCalledWith("large");
  });

  it("passes ready server levels and opaque selection through unchanged", async () => {
    await render(<OrderBookView />);
    const book = await showBook(ethMarket, "sig:4", {
      bids: [{ px: "1881", sz: "2" }],
      asks: [{ px: "1882", sz: "3" }],
    });
    expect(lastPanelProps()).toMatchObject({
      asks: [{ px: "1882", sz: "3" }],
      bids: [{ px: "1881", sz: "2" }],
      referenceMid: "2534",
      grouping: {
        options: book.getState().options,
        selectedOptionId: "sig:4",
        disabled: false,
      },
    });
    expect(lastPanelProps()?.grouping?.options).toContainEqual({ id: "sig:4", label: "1" });
    // 选档原样交回盘口真 `select`（壳不解析 id）：切到另一档 = 盘口进入该档的在途态。
    await act(async () => lastPanelProps()?.grouping?.onSelect("sig:3"));
    expect(book.getState().pendingOptionId).toBe("sig:3");
  });

  it("Spread 指标来自独立真实 BBO，不取 ready 分组档", async () => {
    mocks.bbo = { bid: new BigNumber("2451.9"), ask: new BigNumber("2452.0") };
    await render(<OrderBookView />);
    await showBook(ethMarket, "sig:2", {
      bids: [{ px: "2400", sz: "2" }],
      asks: [{ px: "2500", sz: "3" }],
    });

    expect(lastPanelProps()?.spreadMetrics?.spread?.toFixed()).toBe("0.1");
    expect(lastPanelProps()?.spreadMetrics?.spreadPct?.toFixed(3)).toBe("0.004");
  });

  it("mid 未就绪时保留 chrome 但不暴露真实价格，mid 到达后首次即用权威精度", async () => {
    mocks.mid = undefined;
    seed.assetMid = undefined;
    await render(<OrderBookView />);
    await showBook(ethMarket, "sig:2", {
      bids: [{ px: "2500", sz: "2" }],
      asks: [{ px: "2600", sz: "3" }],
    });

    expect(lastPanelProps()).toMatchObject({
      asks: [],
      bids: [],
      referenceMid: null,
      grouping: { selectedOptionId: "sig:2", disabled: false },
    });
    expect(lastPanelProps()?.grouping?.options).toContainEqual({ id: "sig:2", label: "100" });

    mocks.mid = "2534";
    await pushAssetMid("ETH", "2534");

    expect(lastPanelProps()).toMatchObject({
      asks: [{ px: "2600", sz: "3" }],
      bids: [{ px: "2500", sz: "2" }],
      referenceMid: "2534",
    });
    expect(lastPanelProps()?.market.formatOfficialPrice("3800")).toBe("3,800.0");
  });

  it("下单票已有 mid、assetCtx mid 迟到时，盘口与成交首帧仍守 formatter 同源门", async () => {
    seed.assetMid = undefined;
    seed.recentTrades.mockImplementation(() => [tradeWire("1968.4")]);
    const view = await render(<OrderBookView />);
    await showBook(ethMarket, "sig:2", ETH_BOOK);
    expect(lastPanelProps()).toMatchObject({ bids: [], trades: [], tradesStatus: "loading" });
    await pushAssetMid("ETH", "1968.45");
    expect(lastPanelProps()?.bids).toHaveLength(1);
    expect(lastPanelProps()?.tradesStatus).toBe("ready");
    expect(lastPanelProps()?.trades).toHaveLength(1);
    expect(lastPanelProps()?.market.formatOfficialPrice("1968.4")).toBe("1,968.4");
    await view.rerender(<OrderBookView />);
    expect(lastPanelProps()?.market.formatOfficialPrice("1968.4")).toBe("1,968.4");
  });

  it("compact 与宽屏共用 mid 门及补零精度", async () => {
    seed.assetMid = undefined;
    await render(<OrderBook market={ethMarket} />);
    await showBook(ethMarket, "sig:2", ETH_BOOK);
    expect(lastPanelProps()).toMatchObject({ variant: "sideBySide", animateLevelChanges: true });
    expect(lastPanelProps()?.onLevelClick).toBeUndefined();
    expect(lastPanelProps()?.bids).toEqual([]);
    await pushAssetMid("ETH", "2563.05");
    expect(lastPanelProps()?.bids).toHaveLength(1);
    expect(lastPanelProps()?.market.formatOfficialPrice("2563")).toBe("2,563.0");
  });

  it.each(["failed", "empty"] as const)("参考价未到不覆盖成交 %s 与重试入口", async (status) => {
    seed.assetMid = undefined;
    seed.recentTrades.mockImplementation(() =>
      status === "failed" ? Promise.reject(new Error("boom")) : [],
    );
    await render(<OrderBookView />);
    expect(lastPanelProps()?.tradesStatus).toBe(status);
    // 重试入口即真 feed 的 retry：只有 failed 会重启（再发一次首读），empty 为 no-op。
    await act(async () => lastPanelProps()?.onTradesRetry?.());
    await flush();
    expect(seed.recentTrades).toHaveBeenCalledTimes(status === "failed" ? 2 : 1);
  });

  it("价格列使用 headless 绑定的 market 级展示格式器", async () => {
    await render(<OrderBookView />);

    expect(lastPanelProps()?.market?.formatOfficialPrice("1902")).toBe("1,902.0");
    // 半位样本锁方向：盘口档位是只读镜像，按官方口径 HALF_UP（ADR-0134 门 1）；FLOOR 会印 3,800.0。
    expect(lastPanelProps()?.market?.formatOfficialPrice("3800.05")).toBe("3,800.1");
  });

  it("把当前账户普通挂单按 active grouping 标记到中立 widget 档位", async () => {
    seed.openOrders = [ethOrder("2001")];
    await render(<OrderBookView />);
    await showBook(ethMarket, "sig:2", ETH_BOOK);

    expect(lastPanelProps()?.bids).toEqual([{ px: "2000", sz: "2", hasMarker: true }]);
    expect(lastPanelProps()?.asks).toEqual([{ px: "2100", sz: "3", hasMarker: false }]);
  });

  it("卖单按 ask 档投影并标在 ask 行，不串到 bid 行", async () => {
    // 2050 卖单在 100 档向上取整落 2100，正是 snapshot 的 ask 行；bid 行必须保持干净。
    seed.openOrders = [ethOrder("2050", "sell")];
    await render(<OrderBookView />);
    await showBook(ethMarket, "sig:2", ETH_BOOK);

    expect(lastPanelProps()?.asks).toEqual([{ px: "2100", sz: "3", hasMarker: true }]);
    expect(lastPanelProps()?.bids).toEqual([{ px: "2000", sz: "2", hasMarker: false }]);
  });

  it("挂单快照更新后重算 marker，不留上一帧账户态", async () => {
    seed.openOrders = [ethOrder("2001")];
    await render(<OrderBookView />);
    await showBook(ethMarket, "sig:2", ETH_BOOK);
    expect(lastPanelProps()?.bids).toEqual([{ px: "2000", sz: "2", hasMarker: true }]);

    // openOrders WS 清空 ⇒ useOpenOrders 无挂单，marker 必须同帧消失。
    await pushOpenOrders([]);
    expect(lastPanelProps()?.bids).toEqual([{ px: "2000", sz: "2", hasMarker: false }]);
  });

  it("grouping 切细后旧档位不再残留 marker", async () => {
    seed.openOrders = [ethOrder("2001")];
    await render(<OrderBookView />);
    await showBook(ethMarket, "sig:2", ETH_BOOK);
    expect(lastPanelProps()?.bids).toEqual([{ px: "2000", sz: "2", hasMarker: true }]);

    await showBook(ethMarket, "sig:4", ETH_BOOK);
    expect(lastPanelProps()?.bids).toEqual([{ px: "2000", sz: "2", hasMarker: false }]);
  });

  it("把 perps 成交买卖方和交易员端口交给盘口", async () => {
    const buyer = "0x1111111111111111111111111111111111111111" satisfies Address;
    const seller = "0x2222222222222222222222222222222222222222" satisfies Address;
    seed.recentTrades.mockImplementation(() => [tradeWire("1968.4", { buyer, seller })]);
    await render(<OrderBookView />);
    expect(lastPanelProps()?.trades[0]).toMatchObject({
      px: "1968.4",
      sz: "0.5",
      buyer,
      seller,
    });
    expect(lastPanelProps()?.traderLinks?.getTraderHref(seller)).toBe(
      `/localized/traders/${seller}`,
    );
  });
});
