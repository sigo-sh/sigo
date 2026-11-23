import { act, type ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  perpsRuntimeSlot,
  type AggregatedMarketFundingRate,
  type MarketFundingRange,
} from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { ChartFundingTab } from "./ChartFundingTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * 市场 Funding 历史读口替身：真 `useMarketFundingHistory`（React Query）跑在 fake perps runtime 上，
 * 每次 (coin, range) 取数落到这里——resolve = 成功、reject = 失败、`pending()` = 请求中。
 */
const loadHistory =
  vi.fn<
    (coin: string, range: MarketFundingRange) => Promise<ReadonlyArray<AggregatedMarketFundingRate>>
  >();

function pending(): Promise<never> {
  return new Promise<never>(() => undefined);
}

vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/primitives/row/Row")),
  ...(await vi.importActual("../../../../ui/primitives/divider/Divider")),
  ...(await vi.importActual("../../../../ui/patterns/state-panel/StatePanel")),
  ...(await vi.importActual("../../../../ui/primitives/area-curve/areaCurveMath")),
  ...(await vi.importActual("../../../../ui/primitives/chart-scrub-layer/useChartScrubGesture")),
  ...(await vi.importActual("../../../../ui/primitives/chart-scrub-layer/ChartScrubLayer")),
  ...(await vi.importActual("../../../../ui/primitives/chart-scrub-layer/chartScrubMath")),
  ...(await vi.importActual("../../../../ui/primitives/skeleton/Skeleton")),
  ...(await vi.importActual("../../../../ui/primitives/segmented/Segmented")),
  ...(await vi.importActual("../../../../ui/foundation/radius")),
  ...(await vi.importActual("../../../../ui/primitives/card/Card")),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
// Segmented 的 iOS 分支（SwiftUI Picker）不在本测试范围：走 Android JS 件，原生模块给空替身
vi.mock("@expo/ui/swift-ui", () => ({}));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("react-native-svg", () => ({
  Circle: "Circle",
  Line: "Line",
  Path: "Path",
  Polyline: "Polyline",
  default: "Svg",
}));
// scrub 层（SIGLA-635）要 RNGH + reanimated，两者真身在 vitest 下 import 期即炸（未编译源码），
// 故给最小替身。本文件不测手势本身——命中、双系列读数与符号的断言在 `FundingRateChart.test.tsx`。
vi.mock("react-native-gesture-handler", () => {
  const pan = {
    activeOffsetX: () => pan,
    failOffsetY: () => pan,
    onStart: () => pan,
    onUpdate: () => pan,
    onFinalize: () => pan,
  };
  return {
    Gesture: { Pan: () => pan },
    GestureDetector: ({ children }: { readonly children: ReactNode }) => children,
  };
});
// SVG 图表按渲染树节点名取件 ⇒ `rename` 档；断言读的是求值后的 props ⇒ `eager` 档。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../../__mocks__/reanimatedMock")).createReanimatedMock({
    sharedValue: "frozen",
    animatedComponent: "rename",
    animatedValues: "eager",
  }),
);

const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const hip3Market = new PerpMarket({
  coin: "xyz:NVDA",
  assetIndex: 110_000,
  szDecimals: 3,
  maxLeverage: 10,
  onlyIsolated: true,
  isDelisted: false,
  perpDex: "xyz",
});
const historyRows: ReadonlyArray<AggregatedMarketFundingRate> = [
  {
    time: Date.UTC(2026, 8, 1, 0),
    fundingRate: new BigNumber("0.0001"),
    cumulativeFundingRate: new BigNumber("0.0001"),
  },
  {
    time: Date.UTC(2026, 8, 1, 8),
    fundingRate: new BigNumber("-0.00005"),
    cumulativeFundingRate: new BigNumber("0.00005"),
  },
];
/** range="1h" 的上限点数（bucket 1h × lookback 7d），改前即 168 个 `<Circle>`。 */
const maxRangeRows: ReadonlyArray<AggregatedMarketFundingRate> = Array.from(
  { length: 168 },
  (_, index) => ({
    time: Date.UTC(2026, 8, 1, 0) + index * 3_600_000,
    fundingRate: new BigNumber(index % 3 === 0 ? "-0.00005" : "0.0001"),
    cumulativeFundingRate: new BigNumber("0.0001").times(index + 1),
  }),
);
const i18n = setupI18n({ locale: "en", messages: { en: {} } });

/** 快照 ctx：funding 0.0125%（1h），OI 50000 × mark 2500 = $125M（ETH / HIP-3 同一份）。 */
const SNAPSHOT_CTX = {
  dayNtlVlm: "1",
  funding: "0.000125",
  openInterest: "50000",
  prevDayPx: "2500",
  markPx: "2500",
  midPx: null,
  oraclePx: "2500",
  premium: null,
};

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function queryByTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

/**
 * 测试环境不派发布局事件，手动喂一个非 320pt 的宽（iPhone 17 = 393pt）好让 SVG 出图。
 * 宽量在图根上（SIGLA-635 起两条序列与时间轴共用同一个 x 空间，十字线才对得上）。
 */
async function layoutChart(container: TestInstance, width: number) {
  await act(async () => {
    getByTestId(container, "funding-history-chart").props.onLayout({
      nativeEvent: { layout: { width, height: 240 } },
    });
  });
}

function svgNodeCounts(container: TestInstance, testID: string): Record<string, number> {
  const tally: Record<string, number> = {};
  for (const node of getByTestId(container, testID).queryAll(
    (element) => typeof element.type === "string",
  )) {
    const type = String(node.type);
    tally[type] = (tally[type] ?? 0) + 1;
  }
  return tally;
}

function renderedText(container: TestInstance): string {
  return container
    .queryAll((element) => element.type === "Text")
    .flatMap((element) => {
      const children = Array.isArray(element.props.children)
        ? element.props.children
        : [element.props.children];
      return children.filter((child): child is string => typeof child === "string");
    })
    .join(" ");
}

interface FundingTabHarness {
  readonly renderer: Root;
  readonly queryClient: QueryClient;
  /** 同一份 runtime / QueryClient 下重渲（换 market / key）。 */
  readonly rerender: (market: PerpMarket, key?: string) => Promise<void>;
}

/**
 * 冲掉 query 取数与订阅（微任务），再推一帧：ctx feed 按 rAF 合帧、React Query 的通知按 0ms 定时器批发，
 * 本文件开了假时钟，都得手动推。
 */
async function settle() {
  await act(async () => undefined);
  await act(async () => vi.advanceTimersToNextFrame());
}

async function renderFundingTab(market = ethMarket): Promise<FundingTabHarness> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const runtime = createTestPerpsRuntime({
    assetCtxs: { ETH: SNAPSHOT_CTX, "xyz:NVDA": SNAPSHOT_CTX },
    marketFundingHistory: loadHistory,
  });
  const queryClient = new QueryClient();
  const tree = (current: PerpMarket, key?: string) => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(perpsRuntimeSlot, runtime),
        ]}
      >
        <I18nProvider i18n={i18n}>
          <ChartFundingTab key={key} market={current} />
        </I18nProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  await act(async () => renderer.render(tree(market)));
  await settle();
  return {
    renderer,
    queryClient,
    rerender: async (next, key) => {
      await act(async () => renderer.render(tree(next, key)));
      await settle();
    },
  };
}

/** 失败读走 hook 自带的 1 次重试（默认退避 1s）后才落成 error。 */
async function exhaustRetry() {
  await act(async () => vi.advanceTimersByTimeAsync(1_100));
}

describe("ChartFundingTab", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:17:43.000Z"));
    vi.clearAllMocks();
    loadHistory.mockResolvedValue([]);
  });
  afterEach(() => vi.useRealTimers());

  it("整点前最后半秒 Next funding 显示零倒计时", async () => {
    vi.setSystemTime(new Date("2026-01-01T00:59:59.500Z"));
    const { renderer } = await renderFundingTab();

    const snapshot = getByTestId(renderer.container, "funding-snapshot");
    expect(renderedText(snapshot)).toContain("Next funding 00:00:00");
    expect(renderedText(snapshot)).not.toContain("--:--:--");

    await act(async () => renderer.unmount());
  });

  it("默认请求 8h，并把 1h/8h/D 准确映射到共享 range", async () => {
    const { renderer } = await renderFundingTab();

    expect(loadHistory).toHaveBeenLastCalledWith("ETH", "8h");
    expect(getByTestId(renderer.container, "funding-range-8h").props.accessibilityState).toEqual({
      checked: true,
    });

    await act(async () => getByTestId(renderer.container, "funding-range-1h").props.onPress());
    expect(loadHistory).toHaveBeenLastCalledWith("ETH", "1h");

    await act(async () => getByTestId(renderer.container, "funding-range-1d").props.onPress());
    expect(loadHistory).toHaveBeenLastCalledWith("ETH", "1d");

    // 切回 8h 命中同 key 缓存（不重取）：选中态回到 8h 即映射回共享 range。
    await act(async () => getByTestId(renderer.container, "funding-range-8h").props.onPress());
    expect(getByTestId(renderer.container, "funding-range-8h").props.accessibilityState).toEqual({
      checked: true,
    });
    expect(loadHistory.mock.calls).toEqual([
      ["ETH", "8h"],
      ["ETH", "1h"],
      ["ETH", "1d"],
    ]);
    await act(async () => renderer.unmount());
  });

  it("非空历史显示 Funding 与 Cumulative 双序列、正负图例和时间端点", async () => {
    loadHistory.mockResolvedValue(historyRows);
    const { renderer } = await renderFundingTab();

    getByTestId(renderer.container, "funding-history-chart");
    const fundingSeries = getByTestId(renderer.container, "funding-rate-series");
    const cumulativeSeries = getByTestId(renderer.container, "cumulative-funding-rate-series");
    expect(fundingSeries.props.accessibilityRole).toBe("image");
    expect(fundingSeries.props.accessibilityLabel).toContain("Funding rate");
    expect(cumulativeSeries.props.accessibilityRole).toBe("image");
    expect(cumulativeSeries.props.accessibilityLabel).toContain("Cumulative Funding Rate");
    const positiveKey = getByTestId(renderer.container, "funding-positive-key");
    const negativeKey = getByTestId(renderer.container, "funding-negative-key");
    expect(positiveKey.props.accessibilityRole).toBe("text");
    expect(positiveKey.props.accessibilityLabel).toBe("Positive");
    expect(negativeKey.props.accessibilityRole).toBe("text");
    expect(negativeKey.props.accessibilityLabel).toBe("Negative");
    getByTestId(renderer.container, "funding-time-start");
    getByTestId(renderer.container, "funding-time-end");
    expect(queryByTestId(renderer.container, "funding-history-empty")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it.each([
    { label: "2 点", rows: historyRows },
    { label: "168 点（range=1h 上限）", rows: maxRangeRows },
  ])("$label 时正负标记恒为两条 <Path>，SVG 子节点数与点数解耦", async ({ rows }) => {
    loadHistory.mockResolvedValue(rows);
    const { renderer } = await renderFundingTab();
    await layoutChart(renderer.container, 393);

    // 费率序列 = 零线 + 折线 + 正负各一条 path + scrub 的十字线与交点各一；累计序列不画标记点，故无 path。
    expect(svgNodeCounts(renderer.container, "funding-rate-series")).toEqual({
      Svg: 1,
      Line: 1,
      Polyline: 1,
      Path: 2,
      AnimatedLine: 1,
      AnimatedCircle: 1,
    });
    expect(svgNodeCounts(renderer.container, "cumulative-funding-rate-series")).toEqual({
      Svg: 1,
      Line: 1,
      Polyline: 1,
      AnimatedLine: 1,
      AnimatedCircle: 1,
    });

    const paths = getByTestId(renderer.container, "funding-rate-series").queryAll(
      (element) => element.type === "Path",
    );
    // 两条 path 同色就说明正负分桶塌了；子路径总数必须等于点数。
    expect(new Set(paths.map((path) => String(path.props.fill))).size).toBe(2);
    expect(
      paths.reduce((total, path) => total + (String(path.props.d).match(/M /g)?.length ?? 0), 0),
    ).toBe(rows.length);
    await act(async () => renderer.unmount());
  });

  it("切换到 HIP-3 market 时完整 coin 绑定新 query，且新请求期间移除旧图", async () => {
    loadHistory.mockResolvedValue(historyRows);
    const { renderer, rerender } = await renderFundingTab();
    getByTestId(renderer.container, "funding-history-chart");

    loadHistory.mockReturnValue(pending());
    await rerender(hip3Market);

    expect(loadHistory).toHaveBeenLastCalledWith("xyz:NVDA", "8h");
    getByTestId(renderer.container, "funding-history-loading");
    expect(queryByTestId(renderer.container, "funding-history-chart")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("切 market 后 Retry 只触发新完整 coin 与当前 range 的 query", async () => {
    loadHistory.mockRejectedValue(new Error("down"));
    const { renderer, rerender } = await renderFundingTab();
    await exhaustRetry();

    await act(async () => getByTestId(renderer.container, "funding-range-1d").props.onPress());
    await exhaustRetry();
    await rerender(hip3Market);
    await exhaustRetry();
    expect(loadHistory).toHaveBeenLastCalledWith("xyz:NVDA", "1d");

    loadHistory.mockClear();
    await act(async () =>
      getByTestId(renderer.container, "funding-history-error-retry").props.onPress(),
    );
    expect(loadHistory.mock.calls).toEqual([["xyz:NVDA", "1d"]]);
    await act(async () => renderer.unmount());
  });

  it("无缓存请求显示 loading，成功空数组显示 empty", async () => {
    let resolve: (rows: ReadonlyArray<AggregatedMarketFundingRate>) => void = () => undefined;
    loadHistory.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const { renderer } = await renderFundingTab();
    const loading = getByTestId(renderer.container, "funding-history-loading");
    expect(loading.props.accessibilityRole).toBe("progressbar");
    expect(queryByTestId(renderer.container, "funding-history-empty")).toBeUndefined();

    await act(async () => resolve([]));
    await settle();
    getByTestId(renderer.container, "funding-history-empty");
    expect(queryByTestId(renderer.container, "funding-history-loading")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("失败可 Retry；请求中防重复；成功恢复后再次失败仍可 Retry", async () => {
    loadHistory.mockRejectedValue(new Error("down"));
    const { renderer, queryClient } = await renderFundingTab();
    await exhaustRetry();

    const firstButton = getByTestId(renderer.container, "funding-history-error-retry");
    expect(firstButton.props.accessibilityRole).toBe("button");
    let resolve: (rows: ReadonlyArray<AggregatedMarketFundingRate>) => void = () => undefined;
    loadHistory.mockClear();
    loadHistory.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    await act(async () => firstButton.props.onPress());
    await settle();
    expect(loadHistory).toHaveBeenCalledTimes(1);

    // 重试请求中：只剩 loading，没有可再点的 Retry。
    getByTestId(renderer.container, "funding-history-loading");
    expect(queryByTestId(renderer.container, "funding-history-error-retry")).toBeUndefined();

    await act(async () => resolve(historyRows));
    await settle();
    getByTestId(renderer.container, "funding-history-chart");

    // 恢复后再次失败（缓存作废 + 取数失败）：Retry 回来且仍可用。
    loadHistory.mockRejectedValue(new Error("down again"));
    await act(async () => {
      void queryClient.resetQueries();
    });
    await settle();
    await exhaustRetry();
    loadHistory.mockClear();
    loadHistory.mockResolvedValue(historyRows);
    await act(async () =>
      getByTestId(renderer.container, "funding-history-error-retry").props.onPress(),
    );
    expect(loadHistory).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it.each([
    { isError: false, label: "后台刷新" },
    { isError: true, label: "后台刷新失败" },
  ])("有缓存数据时$label不遮盖现有图", async ({ isError }) => {
    loadHistory.mockResolvedValue(historyRows);
    const { renderer, queryClient } = await renderFundingTab();
    getByTestId(renderer.container, "funding-history-chart");

    // 后台刷新：请求中（或刷新失败）时缓存数据仍在。
    if (isError) loadHistory.mockRejectedValue(new Error("refresh failed"));
    else loadHistory.mockReturnValue(pending());
    await act(async () => {
      void queryClient.refetchQueries();
    });
    if (isError) await exhaustRetry();

    getByTestId(renderer.container, "funding-history-chart");
    expect(queryByTestId(renderer.container, "funding-history-loading")).toBeUndefined();
    expect(queryByTestId(renderer.container, "funding-history-error")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("保留当前 Funding 快照、倒计时、小时周期、OI 与机制说明", async () => {
    const { renderer } = await renderFundingTab();

    getByTestId(renderer.container, "funding-snapshot");
    const text = renderedText(renderer.container);
    expect(text).toContain("Funding rate");
    expect(text).toContain("0.0125%");
    expect(text).toContain("42:17");
    expect(text).toContain("Every hour");
    expect(text).toContain("$125.00M");
    expect(text).toContain("Funding is exchanged between longs and shorts every hour.");
    await act(async () => renderer.unmount());
  });
});
