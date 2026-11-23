// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  render as testingLibraryRender,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime, outcomeFavoritesStore } from "@sigla/outcome/testing";
import { perpFavoriteMarketEntry, perpsRuntimeSlot } from "@sigla/perps";
import {
  activePerpMarketStore,
  createTestPerpsRuntime,
  PerpMarket,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot } from "@sigla/spot";
import {
  activeSpotMarketStore,
  createTestSpotRuntime,
  spotFavoritesStore,
  SpotMarket,
  type TestSpotRuntime,
} from "@sigla/spot/testing";

import { FavoriteBar, type FavoriteBarProps } from "./FavoriteBar";
import { useFavoriteBarPreferences } from "./favoriteBarPreferences";

interface TickerFixture {
  readonly coin: string;
  readonly markPx: string;
  readonly midPx: string | null;
  readonly prevDayPx: string;
  readonly funding: string;
  readonly openInterest: string;
  readonly dayNtlVlm: string;
  readonly oraclePx: string;
  readonly premium: null;
  readonly circulatingSupply: string;
}

// 只摆设 wire 字段；涨跌经真实 factory 与 entity 计算，不在测试中预制投影。

function ticker(midPx: string | null, prevDayPx: string, markPx = "100"): TickerFixture {
  return {
    coin: "HYPE/USDC",
    markPx,
    midPx,
    prevDayPx,
    funding: "0",
    openInterest: "1",
    dayNtlVlm: "1",
    oraclePx: "100",
    premium: null,
    circulatingSupply: "1",
  };
}

const mocks = vi.hoisted(() => ({
  perpCtxs: new Map<string, TickerFixture>(),
  spotCtxs: new Map<string, TickerFixture>(),
  selectTradeMarket: vi.fn(),
}));

// spot 走真 hook：收藏 / 活跃市场是真 store，市场元数据与 ctx 帧由 fake runtime 供给。
// 夹具两行显示名不撞车：定位串即显示名 pair。spot 价格经真 `SpotMarket` 格式化（无替身前缀），
// perp 同样走真 hook：收藏 / 活跃市场是真 store，市场元数据与 `allDexsAssetCtxs` 帧由 fake perps runtime 供给，
// 价格经真 `PerpMarket` 格式化。
const spotMarket = (name: string, wsCoin: string, tokenIdx: number) =>
  new SpotMarket({
    name,
    tokenIdx,
    assetIndex: tokenIdx,
    wsCoin,
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: `0x${tokenIdx}`,
    isCanonical: false,
    isStrict: true,
  });
const SPOT_MARKETS = [spotMarket("HYPE", "@1", 1), spotMarket("PURR", "@2", 2)];
/** spot 价位的期望文本取自真实体格式化（官方口径按价位补精度尾零）。 */
const PURR_PRICE = (px: string) => SPOT_MARKETS[1]!.formatOfficialPriceFormatted(px);
let spotRuntime: TestSpotRuntime;
let perpsRuntime: TestPerpsRuntime;

// szDecimals 5 ⇒ perp 价格至多 1 位小数，与 spot（szDecimals 2）的价位文本错开，断言才分得清两侧。
const perpMarket = (coin: string) =>
  new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals: 5,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
const PERP_MARKETS = [perpMarket("ETH"), perpMarket("BTC")];
/** perp 价位的期望文本取自真实体格式化。 */
const PERP_PRICE = (px: string) => PERP_MARKETS[1]!.formatOfficialPriceFormatted(px);
/** perp 收藏走真 store（进程级单例，经装配期条目取得）。 */
const perpFavoritesStore = perpFavoriteMarketEntry.store;

function setPerpFavorites(keys: string[]): void {
  perpFavoritesStore.setState({ keys });
}

/** perp ctx 摆设：`AssetCtx` 不带 coin / circulatingSupply。 */
function perpAssetCtxs() {
  return Object.fromEntries(
    [...mocks.perpCtxs].map(([coin, { coin: _coin, circulatingSupply: _supply, ...ctx }]) => [
      coin,
      ctx,
    ]),
  );
}

/** 设定 spot 收藏集合（真 store）。 */
function setSpotFavorites(keys: string[]): void {
  spotFavoritesStore.setState({ keys });
}

/** ctx 帧的 `coin` 是 wsCoin。 */
function spotCtxFrame(): TickerFixture[] {
  return [...mocks.spotCtxs].map(([wsCoin, ctx]) => ({ ...ctx, coin: wsCoin }));
}

/** 等 spot 收藏解析出行、ctx 帧落进 feed（元数据走 React Query、ctx 走 WS 首帧，均异步）。 */
async function settleSpot(): Promise<void> {
  const names = spotFavoritesStore
    .getState()
    .keys.flatMap((wsCoin) => SPOT_MARKETS.filter((m) => m.wsCoin === wsCoin))
    .map((m) => m.displayName);
  await waitFor(() => {
    for (const name of names) expect(screen.getByText(name)).toBeTruthy();
    expect(spotRuntime.ctxsFeed.store.getState().ctxs.size).toBe(mocks.spotCtxs.size);
  });
}

/**
 * 等 perp 收藏解析出行、ctx 帧落进展示层：元数据走 React Query、`allDexsAssetCtxs` 走 WS 首帧（订阅后一拍推），
 * 展示 store 按 rAF 合帧——订阅建立后再让两帧。
 */
async function settlePerp(): Promise<void> {
  const names = perpFavoritesStore
    .getState()
    .keys.flatMap((coin) => PERP_MARKETS.filter((m) => m.coin === coin))
    .map((m) => m.displayName);
  await waitFor(() => {
    for (const name of names) expect(screen.getByText(name)).toBeTruthy();
    expect(perpsRuntime.sdk.activeKeys()).toContain("allDexsAssetCtxs");
  });
  await act(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

/** perp + spot 两侧都就位。 */
async function settle(): Promise<void> {
  await settlePerp();
  await settleSpot();
}

/** outcome 走真 hook：收藏是真 store，universe 由 fake runtime 供给（默认空名单，收藏都解析不到）。 */
function setOutcomeFavorites(keys: ReadonlyArray<string>): void {
  outcomeFavoritesStore.setState({ keys: [...keys] });
}

function renderFavoriteBar(
  props: FavoriteBarProps = {
    currentKind: "perp",
    onSelectMarket: mocks.selectTradeMarket,
  },
) {
  i18n.load("en", {});
  i18n.activate("en");
  spotRuntime = createTestSpotRuntime({ markets: SPOT_MARKETS, assetCtxs: spotCtxFrame() });
  const runtime = spotRuntime;
  perpsRuntime = createTestPerpsRuntime({
    markets: PERP_MARKETS,
    assetCtxs: perpAssetCtxs(),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return testingLibraryRender(
    <I18nProvider i18n={i18n}>
      <FavoriteBar {...props} />
    </I18nProvider>,
    {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          <RuntimeRegistryProvider
            create={() => [
              bindRuntime(perpsRuntimeSlot, perpsRuntime),
              bindRuntime(spotRuntimeSlot, runtime),
              bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
            ]}
          >
            {children}
          </RuntimeRegistryProvider>
        </QueryClientProvider>
      ),
    },
  );
}

function expectFixedFavoriteBarHeight(): void {
  expect(screen.getByTestId("favorite-bar").className).toContain("h-8.5");
}

describe("FavoriteBar", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
    useFavoriteBarPreferences.setState({ mode: "change" });
    activePerpMarketStore.setState({ coin: "ETH", intent: "push" });
    activeSpotMarketStore.setState({ coin: "HYPE/USDC", intent: "push" });
    setPerpFavorites([]);
    setSpotFavorites([]);
    setOutcomeFavorites([]);
    mocks.perpCtxs = new Map();
    mocks.spotCtxs = new Map();
    mocks.selectTradeMarket.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("首次默认展示 24h 涨跌幅", async () => {
    setPerpFavorites(["ETH"]);
    mocks.perpCtxs = new Map([["ETH", ticker("110", "100")]]);
    renderFavoriteBar();
    await settlePerp();

    expect(screen.getByRole("radio", { name: "24h Change" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByText("+10.00%")).toBeTruthy();
  });

  it("Perp 与 Spot 收藏按显示名混排，不改变各自收藏集合", async () => {
    setPerpFavorites(["ETH", "BTC"]);
    setSpotFavorites(["@2", "@1"]);
    renderFavoriteBar();
    await settle();

    const names = [...screen.getByTestId("favorite-bar").querySelectorAll("button")]
      .filter((button) => button.getAttribute("role") !== "radio")
      .map((button) => button.firstElementChild?.textContent);
    expect(names).toEqual(["BTC-USDC", "ETH-USDC", "HYPE/USDC", "PURR/USDC"]);
    expect(perpFavoritesStore.getState().keys).toEqual(["ETH", "BTC"]);
    expect(spotFavoritesStore.getState().keys).toEqual(["@2", "@1"]);
  });

  it("真实横向溢出后显示右箭头，点击以 220px 平滑滚动", async () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    const total = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(800);
    const scrollBy = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
    Object.defineProperty(HTMLElement.prototype, "scrollBy", {
      configurable: true,
      value: scrollBy,
    });
    setPerpFavorites(["ETH", "BTC"]);
    renderFavoriteBar();

    await waitFor(() => expect(screen.getByRole("button", { name: "Scroll right" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Scroll left" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Scroll right" }));
    expect(scrollBy).toHaveBeenCalledWith({ left: 220, behavior: "smooth" });
    width.mockRestore();
    total.mockRestore();
    vi.unstubAllGlobals();
  });

  it.each(["perp", "spot", "outcome"] as const)("%s 页零存储收藏不渲染条壳", (currentKind) => {
    renderFavoriteBar({ currentKind, onSelectMarket: mocks.selectTradeMarket });

    expect(screen.queryByTestId("favorite-bar")).toBeNull();
    expect(screen.queryByTestId("favorite-bar-star")).toBeNull();
    expect(screen.queryByRole("radio", { name: "Price" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "24h Change" })).toBeNull();
  });

  it.each([
    { perp: ["UNKNOWN"], spot: [], outcome: [] },
    { perp: [], spot: ["@404"], outcome: [] },
    { perp: [], spot: [], outcome: ["question:404"] },
  ])("未解析的存储收藏仍保留条壳：%j", ({ perp, spot, outcome }) => {
    setPerpFavorites(perp);
    setSpotFavorites(spot);
    setOutcomeFavorites(outcome);
    renderFavoriteBar();

    expectFixedFavoriteBarHeight();
    expect(screen.getByTestId("favorite-bar-star")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Price" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "24h Change" })).toBeTruthy();
    expect(screen.getByTestId("favorite-bar-scroll").firstElementChild?.children).toHaveLength(0);
  });

  it("未解析收藏经过空态再出现时清理旧节点并重接滚轮监听", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(800);
    setPerpFavorites(["UNKNOWN"]);
    const { rerender } = renderFavoriteBar();
    const previousScroll = screen.getByTestId("favorite-bar-scroll");
    const firstWheel = new WheelEvent("wheel", { deltaY: 100, cancelable: true });
    fireEvent(previousScroll, firstWheel);
    expect(firstWheel.defaultPrevented).toBe(true);

    act(() => setPerpFavorites([]));
    rerender(
      <I18nProvider i18n={i18n}>
        <FavoriteBar currentKind="perp" onSelectMarket={mocks.selectTradeMarket} />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("favorite-bar")).toBeNull();
    const removedWheel = new WheelEvent("wheel", { deltaY: 100, cancelable: true });
    fireEvent(previousScroll, removedWheel);
    expect(removedWheel.defaultPrevented).toBe(false);

    act(() => setPerpFavorites(["UNKNOWN"]));
    rerender(
      <I18nProvider i18n={i18n}>
        <FavoriteBar currentKind="perp" onSelectMarket={mocks.selectTradeMarket} />
      </I18nProvider>,
    );
    const currentScroll = screen.getByTestId("favorite-bar-scroll");
    expect(currentScroll).not.toBe(previousScroll);
    const restoredWheel = new WheelEvent("wheel", { deltaY: 100, cancelable: true });
    fireEvent(currentScroll, restoredWheel);
    expect(restoredWheel.defaultPrevented).toBe(true);
    expect(currentScroll.scrollLeft).toBe(100);
  });

  it("仅 Perp 与仅 Spot 之间复用同一条非空壳", async () => {
    setPerpFavorites(["ETH"]);
    mocks.perpCtxs = new Map([["ETH", ticker("2400", "2300")]]);
    const { rerender } = renderFavoriteBar();
    await settlePerp();

    const bar = screen.getByTestId("favorite-bar");
    expectFixedFavoriteBarHeight();
    expect(screen.getByTestId("favorite-bar-star")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Price" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "24h Change" })).toBeTruthy();
    expect(screen.getByText("ETH-USDC")).toBeTruthy();
    expect(screen.queryByText("HYPE/USDC")).toBeNull();

    mocks.spotCtxs = new Map([["@1", ticker("38", "37")]]);
    // 推帧前等 spotAssetCtxs 订阅真正建立（transport 异步开订阅），否则这一帧没人收。
    await waitFor(() => expect(spotRuntime.sdk.activeKeys()).toContain("spotAssetCtxs"));
    // 两侧收藏同一拍换：中间不出现「零收藏」帧，条壳才谈得上复用。
    act(() => {
      setPerpFavorites([]);
      setSpotFavorites(["@1"]);
      spotRuntime.sdk.push("spotAssetCtxs", undefined, spotCtxFrame());
    });
    rerender(
      <I18nProvider i18n={i18n}>
        <FavoriteBar currentKind="spot" onSelectMarket={mocks.selectTradeMarket} />
      </I18nProvider>,
    );
    await settle();
    expect(screen.getByTestId("favorite-bar")).toBe(bar);
    expectFixedFavoriteBarHeight();
    expect(screen.queryByText("ETH-USDC")).toBeNull();
    expect(screen.getByText("HYPE/USDC")).toBeTruthy();
  });

  it("价格模式按各市场格式化 Perp 与 Spot，并过滤两侧失效 identity", async () => {
    setPerpFavorites(["BTC", "UNKNOWN"]);
    setSpotFavorites(["@1", "@404"]);
    mocks.perpCtxs = new Map([["BTC", ticker("62500.5", "62000")]]);
    mocks.spotCtxs = new Map([["@1", ticker("38.631", "37")]]);

    renderFavoriteBar();
    await settle();
    fireEvent.click(screen.getByRole("radio", { name: "Price" }));
    expectFixedFavoriteBarHeight();
    expect(screen.getByText("BTC-USDC")).toBeTruthy();
    expect(screen.getByText(PERP_PRICE("62500.5"))).toBeTruthy();
    expect(screen.getByText("HYPE/USDC")).toBeTruthy();
    expect(screen.getByText("38.631")).toBeTruthy();
    expect(screen.queryByText("UNKNOWN")).toBeNull();
    expect(screen.queryByText("@404")).toBeNull();
  });

  it("百分比模式同步切换全部项目，并区分正、负与零涨跌", async () => {
    setPerpFavorites(["ETH", "BTC"]);
    setSpotFavorites(["@1"]);
    mocks.perpCtxs = new Map([
      ["ETH", ticker("2400", "2432")],
      ["BTC", ticker("62000", "62000")],
    ]);
    mocks.spotCtxs = new Map([["@1", ticker("38.631", "27.073")]]);
    renderFavoriteBar();
    await settle();

    expectFixedFavoriteBarHeight();
    fireEvent.click(screen.getByRole("radio", { name: "24h Change" }));

    expect(screen.getByText("-1.32%")).toBeTruthy();
    expect(screen.getByText("0.00%")).toBeTruthy();
    expect(screen.getByText("+42.69%")).toBeTruthy();
    expect(screen.queryByText(PERP_PRICE("2400"))).toBeNull();
    expect(screen.queryByText("38.631")).toBeNull();
  });

  it("行情缺失或非法时显示破折号，不把非法值或缺失涨跌伪装为零", async () => {
    setPerpFavorites(["ETH", "BTC"]);
    setSpotFavorites(["@2"]);
    mocks.perpCtxs = new Map([
      ["ETH", ticker("NaN", "2400")],
      ["BTC", ticker("62000", "0")],
    ]);

    renderFavoriteBar();
    await settle();
    fireEvent.click(screen.getByRole("radio", { name: "Price" }));
    expectFixedFavoriteBarHeight();
    expect(screen.getAllByText("—")).toHaveLength(2);

    fireEvent.click(screen.getByRole("radio", { name: "24h Change" }));
    expect(screen.getAllByText("—")).toHaveLength(3);
    expect(screen.queryByText("0.00%")).toBeNull();
  });

  it("Perp 与 Spot 项分别导航到正确市场，并仅标记当前 kind 的市场", async () => {
    setPerpFavorites(["ETH"]);
    setSpotFavorites(["@1"]);
    mocks.perpCtxs = new Map([["ETH", ticker("2400", "2300")]]);
    mocks.spotCtxs = new Map([["@1", ticker("38", "37")]]);
    renderFavoriteBar({ currentKind: "spot", onSelectMarket: mocks.selectTradeMarket });
    await settle();

    const perp = screen.getByRole("button", { name: /ETH-USDC/ });
    const spot = screen.getByRole("button", { name: /HYPE\/USDC/ });
    expect(perp.getAttribute("aria-current")).toBeNull();
    expect(spot.getAttribute("aria-current")).toBe("page");

    fireEvent.click(perp);
    fireEvent.click(spot);
    expect(mocks.selectTradeMarket).toHaveBeenNthCalledWith(1, { kind: "perp", locator: "ETH" });
    expect(mocks.selectTradeMarket).toHaveBeenNthCalledWith(2, {
      kind: "spot",
      locator: "HYPE/USDC",
    });
  });

  it.each([
    ["110", "text-long", "+10.00%"],
    ["90", "text-short", "-10.00%"],
    ["100", "text-foreground", "0.00%"],
  ])("两类收藏 mid %s 的价格与百分比使用同一涨跌色", async (midPx, tone, percentage) => {
    setPerpFavorites(["BTC"]);
    setSpotFavorites(["@2"]);
    mocks.perpCtxs = new Map([["BTC", ticker(midPx, "100", "50")]]);
    mocks.spotCtxs = new Map([["@2", ticker(midPx, "100", "100")]]);
    renderFavoriteBar();
    await settle();
    fireEvent.click(screen.getByRole("radio", { name: "Price" }));

    for (const text of [PERP_PRICE(midPx), PURR_PRICE(midPx)]) {
      expect(screen.getByText(text).classList.contains(tone)).toBe(true);
    }
    fireEvent.click(screen.getByRole("radio", { name: "24h Change" }));
    const metrics = screen.getAllByText(percentage);
    expect(metrics).toHaveLength(2);
    for (const metric of metrics) expect(metric.classList.contains(tone)).toBe(true);
  });

  it.each([null, "0", "-1", "NaN", "Infinity", "-Infinity"])(
    "两类收藏 mid %s 不可用时两模式显示 muted 破折号，且仍可导航",
    async (midPx) => {
      setPerpFavorites(["BTC"]);
      setSpotFavorites(["@2"]);
      mocks.perpCtxs = new Map([["BTC", ticker(midPx, "100")]]);
      mocks.spotCtxs = new Map([["@2", ticker(midPx, "100")]]);
      renderFavoriteBar();
      await settle();

      for (const mode of ["Price", "24h Change"]) {
        fireEvent.click(screen.getByRole("radio", { name: mode }));
        const metrics = screen.getAllByText("—");
        expect(metrics).toHaveLength(2);
        for (const metric of metrics) {
          expect(metric.classList.contains("text-muted-foreground")).toBe(true);
        }
        fireEvent.click(screen.getByRole("button", { name: /BTC-USDC/ }));
        fireEvent.click(screen.getByRole("button", { name: /PURR\/USDC/ }));
      }
      expect(mocks.selectTradeMarket.mock.calls).toEqual([
        [{ kind: "perp", locator: "BTC" }],
        [{ kind: "spot", locator: "PURR/USDC" }],
        [{ kind: "perp", locator: "BTC" }],
        [{ kind: "spot", locator: "PURR/USDC" }],
      ]);
    },
  );

  it.each(["0", "-1", "NaN", "Infinity", "-Infinity"])(
    "昨日价格 %s 无效不遮蔽有效 mid 价格；涨跌不可用时保持 muted",
    async (prevDayPx) => {
      setPerpFavorites(["BTC"]);
      setSpotFavorites(["@2"]);
      mocks.perpCtxs = new Map([["BTC", ticker("110", prevDayPx)]]);
      mocks.spotCtxs = new Map([["@2", ticker("110", prevDayPx)]]);
      renderFavoriteBar();
      await settle();
      fireEvent.click(screen.getByRole("radio", { name: "Price" }));
      expect(screen.getByText(PERP_PRICE("110")).classList.contains("text-muted-foreground")).toBe(
        true,
      );
      expect(screen.getByText(PURR_PRICE("110")).classList.contains("text-muted-foreground")).toBe(
        true,
      );
      fireEvent.click(screen.getByRole("radio", { name: "24h Change" }));
      expect(screen.getAllByText("—")).toHaveLength(2);
    },
  );

  it("mark 非有限值不阻断有效 mid 价格与涨跌", async () => {
    setPerpFavorites(["BTC"]);
    setSpotFavorites(["@2"]);
    mocks.perpCtxs = new Map([["BTC", ticker("110", "100", "NaN")]]);
    mocks.spotCtxs = new Map([["@2", ticker("110", "100", "Infinity")]]);
    renderFavoriteBar();
    await settle();
    fireEvent.click(screen.getByRole("radio", { name: "Price" }));
    expect(screen.getByText(PERP_PRICE("110"))).toBeTruthy();
    expect(screen.getByText(PURR_PRICE("110"))).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "24h Change" }));
    expect(screen.getAllByText("+10.00%")).toHaveLength(2);
  });
});
