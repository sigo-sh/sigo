import { act, createElement, type ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot, type AssetCtx } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, type TestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { platformRuntime } from "../../../../boot/platformRuntime";
import { ChartRecentTradesTab } from "./ChartRecentTradesTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  /** 参考 mid（`activeAssetCtx.midPx`）；undefined = ctx 帧带 `midPx: null`（参考价未就绪）。 */
  mid: "2450.25" as string | undefined,
  openURL: vi.fn(),
  openTrader: vi.fn(),
  /**
   * 最近成交种子读（HL `recentTrades`）：真 `useRecentTrades` 的 trades feed 先拉它再接 WS——
   * resolve 空数组 = genuine empty，reject = failed，永不 resolve = loading。
   */
  recentTrades: vi.fn<(params: { coin: string }) => Promise<unknown>>(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Linking: { openURL: mocks.openURL },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
// 盘口/成交面板消费 Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("../../../../platform/navigation/useOpenTrader", () => ({
  useOpenTrader: () => mocks.openTrader,
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../ui", async () => ({
  ActionMenu: ({ children, ...props }: Record<string, unknown>) =>
    createElement("ActionMenu", props, children as ReactNode),
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../ui/patterns/state-panel/StatePanel")),
  SkeletonList: (await import("../../../../ui/testing")).SkeletonListFake,
  ...(await vi.importActual("../../../../ui/primitives/skeleton/Skeleton")),
  ...(await vi.importActual("../../../../ui/primitives/skeleton/skeletonSlotKeys")),
  Button: "Text",
}));

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const btcMarket = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});
const originalNetwork = platformRuntime.network.getCurrentNetwork();
const i18n = setupI18n({ locale: "en", messages: { en: {} } });
/** 2026-09-03T01:46:40.000Z。展示走本地时钟，期望串不能写死某一时区的钟点。 */
const TRADE_AT_MS = 1_788_400_000_000;

function localTradeClock(ms: number): string {
  const date = new Date(ms);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const BUYER = "0x1111111111111111111111111111111111111111" as const;
const SELLER = "0x2222222222222222222222222222222222222222" as const;
const ROW_TEST_ID = "recent-trade-row-1788400000000-ETH-42";

/** HL `recentTrades` / WS `trades` 共用的 wire 成交（identity = `time:coin:tid`，Explorer 链接由 hash 判定）。 */
function trade(
  hash: string,
  addresses: { readonly buyer?: string; readonly seller?: string } = {},
  overrides: { readonly px?: string; readonly tid?: number } = {},
) {
  return {
    coin: "ETH",
    side: "B",
    px: overrides.px ?? "2450.25",
    sz: "0.125",
    hash,
    time: TRADE_AT_MS,
    tid: overrides.tid ?? 42,
    ...(addresses.buyer === undefined && addresses.seller === undefined
      ? {}
      : { users: [addresses.buyer ?? "", addresses.seller ?? ""] }),
  };
}

function pending(): Promise<never> {
  return new Promise<never>(() => undefined);
}

function ctxFrame(mid: string | undefined): AssetCtx {
  return {
    dayNtlVlm: "1",
    funding: "0",
    openInterest: "1",
    prevDayPx: "2450",
    markPx: "2450.25",
    midPx: mid ?? null,
    oraclePx: "2450.25",
    premium: null,
  };
}

async function flush(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      // 种子读 / ctx / trades feed 按 rAF 合帧：每拍等过一帧。
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

interface TabHarness {
  readonly renderer: ReturnType<typeof createRoot>;
  readonly runtime: TestPerpsRuntime;
  readonly rerender: (market: PerpMarket) => Promise<void>;
}

/** 真 `useRecentTrades` / `useOrderBookPriceFormatterState` 跑在 fake perps runtime 上。 */
async function renderTab(current: PerpMarket = market): Promise<TabHarness> {
  const runtime = createTestPerpsRuntime({
    assetCtxs: { ETH: ctxFrame(mocks.mid), BTC: ctxFrame(mocks.mid) },
    info: { recentTrades: mocks.recentTrades },
  });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const queryClient = new QueryClient();
  const tree = (next: PerpMarket) => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(perpsRuntimeSlot, runtime),
        ]}
      >
        <I18nProvider i18n={i18n}>
          <ChartRecentTradesTab market={next} />
        </I18nProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  await act(async () => renderer.render(tree(current)));
  await flush();
  return {
    renderer,
    runtime,
    rerender: async (next) => {
      await act(async () => renderer.render(tree(next)));
      await flush();
    },
  };
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

describe("ChartRecentTradesTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mid = "2450.25";
    platformRuntime.network.switchNetwork("testnet");
    mocks.openURL.mockResolvedValue(true);
    mocks.recentTrades.mockReturnValue(pending());
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(() => platformRuntime.network.switchNetwork(originalNetwork));

  it("整列与行无障碍文本共用当前参考价精度", async () => {
    mocks.mid = "10000";
    mocks.recentTrades.mockResolvedValue([
      trade("0xabc", {}, { px: "9999" }),
      trade("0xdef", {}, { px: "10001", tid: 43 }),
    ]);
    const { renderer } = await renderTab();
    const rows = renderer.container.queryAll((element) => element.type === "ActionMenu");
    expect(rows).toHaveLength(2);
    expect(
      rows.map((row) => row.queryAll((element) => element.type === "Text")[0]?.props.children),
    ).toEqual(["9,999", "10,001"]);
    expect(rows[0]?.props.accessibilityLabel).toBe(
      `Trade at 9,999, quantity 0.1250, time ${localTradeClock(TRADE_AT_MS)}`,
    );
    expect(rows[1]?.props.accessibilityLabel).toBe(
      `Trade at 10,001, quantity 0.1250, time ${localTradeClock(TRADE_AT_MS)}`,
    );
    await act(async () => renderer.unmount());
  });

  it("成交先到但 reference 未到时不回退精度，reference 到后才显示", async () => {
    mocks.mid = undefined;
    mocks.recentTrades.mockResolvedValue([trade("0xabc")]);
    const { renderer, runtime } = await renderTab();
    getByTestId(renderer.container, "recent-trades-loading");
    expect(renderer.container.queryAll((element) => element.type === "ActionMenu")).toHaveLength(0);

    await act(async () =>
      runtime.sdk.push(
        "activeAssetCtx",
        { coin: "ETH" },
        { coin: "ETH", ctx: ctxFrame("2450.25") },
      ),
    );
    await flush();
    expect(getByTestId(renderer.container, ROW_TEST_ID).props.accessibilityLabel).toContain(
      "2,450.3",
    );
    await act(async () => renderer.unmount());
  });

  it("loading 显示原生进度与可访问状态文案，不误报空态", async () => {
    const { renderer } = await renderTab();

    const loading = getByTestId(renderer.container, "recent-trades-loading");
    expect(loading.props.accessibilityRole).toBe("progressbar");
    expect(loading.props.accessibilityLabel).toBe("Loading recent trades");
    expect(loading.props.accessibilityLiveRegion).toBe("polite");
    expect(
      renderer.container.queryAll((element) => element.props.testID === "recent-trades-empty"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("empty 只在 hook 明确发布 genuine empty 时显示", async () => {
    mocks.mid = undefined;
    mocks.recentTrades.mockResolvedValue([]);
    const { renderer } = await renderTab();

    const empty = getByTestId(renderer.container, "recent-trades-empty");
    expect(empty.props.children).toBe("No recent trades");
    expect(
      renderer.container.queryAll((element) => element.props.testID === "recent-trades-loading"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("failed 发布 alert/live announcement 与具名 Retry button", async () => {
    mocks.mid = undefined;
    mocks.recentTrades.mockRejectedValue(new Error("down"));
    const { renderer } = await renderTab();

    const failed = getByTestId(renderer.container, "recent-trades-failed");
    const error = failed.queryAll(
      (element) => element.type === "Text" && element.props.accessibilityRole === "alert",
    );
    expect(error).toHaveLength(1);
    expect(error[0]?.props.children).toBe("Recent trades are unavailable.");
    expect(error[0]?.props.accessibilityLiveRegion).toBe("assertive");
    const retryButton = getByTestId(renderer.container, "recent-trades-failed-retry");
    expect(retryButton.props.accessibilityLabel).toBe("Retry recent trades");

    // Retry = feed 重启：种子读重拉一次。
    expect(mocks.recentTrades).toHaveBeenCalledTimes(1);
    act(() => retryButton.props.onPress());
    await flush();
    expect(mocks.recentTrades).toHaveBeenCalledTimes(2);
    await act(async () => renderer.unmount());
  });

  it("自动恢复后移除错误节点并显示新成交", async () => {
    mocks.recentTrades.mockRejectedValue(new Error("down"));
    const { renderer, runtime } = await renderTab();
    getByTestId(renderer.container, "recent-trades-failed");

    // WS 恢复推来新成交。
    await act(async () => runtime.sdk.push("trades", { coin: "ETH" }, [trade("0xabc")]));
    await flush();

    expect(
      renderer.container.queryAll((element) => element.props.testID === "recent-trades-failed"),
    ).toHaveLength(0);
    getByTestId(renderer.container, ROW_TEST_ID);
    await act(async () => renderer.unmount());
  });

  it("market 变化先呈现新 coin loading，不保留旧市场成交行", async () => {
    mocks.recentTrades.mockImplementation(({ coin }) =>
      coin === "ETH" ? Promise.resolve([trade("0xabc")]) : pending(),
    );
    const { renderer, runtime, rerender } = await renderTab();
    getByTestId(renderer.container, ROW_TEST_ID);

    await rerender(btcMarket);

    getByTestId(renderer.container, "recent-trades-loading");
    expect(
      renderer.container.queryAll((element) => element.props.testID === ROW_TEST_ID),
    ).toHaveLength(0);
    expect(mocks.recentTrades).toHaveBeenLastCalledWith({ coin: "BTC" }, expect.anything());
    expect(runtime.sdk.activeKeys()).toContain("trades:BTC");
    await act(async () => renderer.unmount());
  });

  it("成交行动作菜单列出买方 / 卖方 / Explorer，选人经 useOpenTrader 跳交易员页", async () => {
    mocks.recentTrades.mockResolvedValue([trade("0xabc", { buyer: BUYER, seller: SELLER })]);
    const { renderer } = await renderTab();

    const row = getByTestId(renderer.container, ROW_TEST_ID);
    getByTestId(renderer.container, "chart-panel-trades");
    // 成交价是只读镜像：`2450.25` 落在半位上 ⇒ 镜像门 ROUND_HALF_UP 出 `2,450.3`
    // （旧 FLOOR 出 `2,450.2`，与官方差一分，SIGLA-746 / ADR-0134 决策 1）。
    expect(row.props.accessibilityLabel).toBe(
      `Trade at 2,450.3, quantity 0.1250, time ${localTradeClock(TRADE_AT_MS)}`,
    );
    expect(row.props.actions.map((action: { key: string }) => action.key)).toEqual([
      "buyer",
      "seller",
      "explorer",
    ]);
    expect(row.props.actions[0]?.label).toBe("Buyer 0x1111…1111");
    expect(row.props.actions[1]?.label).toBe("Seller 0x2222…2222");
    expect(row.props.actions[2]?.label).toBe("View on Explorer");
    expect(mocks.openURL).not.toHaveBeenCalled();
    expect(mocks.openTrader).not.toHaveBeenCalled();

    act(() => row.props.onAction("buyer"));
    expect(mocks.openTrader).toHaveBeenCalledWith({ address: BUYER });
    act(() => row.props.onAction("seller"));
    expect(mocks.openTrader).toHaveBeenLastCalledWith({ address: SELLER });
    expect(mocks.openURL).not.toHaveBeenCalled();

    await act(async () => row.props.onAction("explorer"));
    expect(mocks.openURL).toHaveBeenCalledWith(
      "https://app.hyperliquid-testnet.xyz/explorer/tx/0xabc",
    );
    // 菜单动作不触发重新取数。
    expect(mocks.recentTrades).toHaveBeenCalledTimes(1);

    const hiddenIconContainer = renderer.container.queryAll(
      (element) => element.props.importantForAccessibility === "no-hide-descendants",
    );
    expect(hiddenIconContainer).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("地址为空时对应菜单项隐藏，仅剩的入口不受牵连", async () => {
    mocks.recentTrades.mockResolvedValue([trade("0xabc", { seller: SELLER })]);
    const { renderer } = await renderTab();

    const row = getByTestId(renderer.container, ROW_TEST_ID);
    expect(row.props.actions.map((action: { key: string }) => action.key)).toEqual([
      "seller",
      "explorer",
    ]);
    await act(async () => renderer.unmount());
  });

  it("买方 / 卖方 / Explorer 全空时成交行不可点，也不弹空菜单", async () => {
    mocks.recentTrades.mockResolvedValue([trade("0x0")]);
    const { renderer } = await renderTab();

    expect(renderer.container.queryAll((element) => element.type === "ActionMenu")).toHaveLength(0);
    const row = getByTestId(renderer.container, ROW_TEST_ID);
    expect(row.type).toBe("View");
    expect(row.props.onPress).toBeUndefined();
    expect(mocks.openURL).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("外链平台调用失败时记录成交上下文且不抛出未处理 rejection", async () => {
    const openError = new Error("browser unavailable");
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.openURL.mockRejectedValueOnce(openError);
    mocks.recentTrades.mockResolvedValue([trade("0xabc")]);
    const { renderer } = await renderTab();

    act(() => getByTestId(renderer.container, ROW_TEST_ID).props.onAction("explorer"));
    await vi.waitFor(() =>
      expect(errorLog).toHaveBeenCalledWith("[ChartRecentTradesView] 无法打开成交 Explorer", {
        error: openError,
        identity: "1788400000000:ETH:42",
        url: "https://app.hyperliquid-testnet.xyz/explorer/tx/0xabc",
      }),
    );

    await act(async () => renderer.unmount());
  });

  it.each(["", "0x0", `0x${"0".repeat(64)}`])(
    "hash=%j 且无买卖方时不发布可激活入口",
    async (hash) => {
      mocks.recentTrades.mockResolvedValue([trade(hash)]);
      const { renderer } = await renderTab();

      expect(renderer.container.queryAll((element) => element.type === "ActionMenu")).toHaveLength(
        0,
      );
      expect(mocks.openURL).not.toHaveBeenCalled();
      await act(async () => renderer.unmount());
    },
  );
});
