// useMarketListRows = 三个 context entry hook 的组合 + display 投影（ADR-0179）。三个 entry hook 都走真身：
// perp 跑在 fake perps runtime 上（市场 + 全 dex ctx 帧，改价 = 推一帧新 ctx），spot / outcome 是
// 空 universe 的 fake runtime（spot / outcome 行恒空；spot 只摆 USDC token 供 perp 计价后缀）：
// wire 字段级增量与失焦冻结归各 context 的 `*SelectorEntry.test.ts` / `use*SelectorEntries.test.tsx`；
// 这里守 display 层的结构性保证（ADR-0151）：
// - entry 同一引用 ⇒ 行同一引用、行组件不重渲；只换一个 entry ⇒ 只有该行重投影、重渲；
// - entry 数组都没换（失焦时三个 hook 交回冻结快照即此形）⇒ 整表同一引用、零 selectMarkets。
import { act, createElement, memo, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_MARKET_SELECTOR_PREFERENCES } from "@sigla/market-selector";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot, type AssetCtx } from "@sigla/perps";
import { createTestPerpsRuntime, type TestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import type { MarketListPageDeps } from "./marketListPresentation";
import type { MarketListRow } from "./marketListProjection";
import type { MarketListRows as MarketListRowsResult, MarketListState } from "./useMarketList";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  /** outcome meta 永不返回 ⇒ outcome universe 停在加载态。 */
  outcomeMetaPending: false,
  getItemType: undefined as ((row: MarketListRow) => string) | undefined,
  selectMarkets: vi.fn(),
  rowRenders: [] as string[],
}));

vi.mock("../navigation/screenDemandContext", () => ({ useScreenDemand: () => undefined }));
vi.mock("@sigla/market-selector", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/market-selector")>();
  mocks.selectMarkets.mockImplementation(actual.selectMarkets);
  return { ...actual, selectMarkets: mocks.selectMarkets };
});
vi.mock("@lingui/react", () => ({
  useLingui: () => {
    const translate = (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id);
    return { _: translate, i18n: { _: translate } };
  },
}));
// 行组件换成渲染计数器：本文件钉的是「哪几行重渲」，行内版式有 MarketPickerSheet.test 管。
vi.mock("./MarketListRow", () => ({
  MarketListRow: ({ row }: { readonly row: MarketListRow }) => {
    mocks.rowRenders.push(row.key);
    return null;
  },
  MarketListSkeleton: () => null,
}));
vi.mock("../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  // 与 FlashList v2 的 ViewHolder 同一判据：`React.memo`，item / index / renderItem 身份都没变就整格跳过
  // （真件还比 layout 等容器侧 props，与行数据无关）。本仓不用 flash-list 的官方 mock，假件自己写。
  // react-doctor-disable-next-line react-doctor/react-compiler-no-manual-memoization -- 测试替身复刻第三方 ViewHolder 的 memo 边界，不是业务组件手写 memo
  const Cell = memo(function Cell({
    item,
    index,
    renderItem,
  }: {
    readonly item: MarketListRow;
    readonly index: number;
    readonly renderItem: (info: { item: MarketListRow; index: number }) => ReactNode;
  }) {
    return renderItem({ item, index });
  });
  const FakeList = ({
    data,
    renderItem,
    keyExtractor,
    getItemType,
  }: {
    data: readonly MarketListRow[];
    keyExtractor: (row: MarketListRow) => string;
    renderItem: (info: { item: MarketListRow; index: number }) => ReactNode;
    getItemType?: (row: MarketListRow) => string;
  }) => {
    mocks.getItemType = getItemType;
    return React.createElement(
      "FlashList",
      null,
      data.map((item, index) =>
        React.createElement(Cell, { key: keyExtractor(item), item, index, renderItem }),
      ),
    );
  };
  return { FlashList: FakeList, MarketListEmpty: () => null };
});

const { useMarketListRows, createTabSelectionCache, resolveMobilePreferences } =
  await import("./useMarketList");
const { MarketListRows } = await import("./MarketListRows");

const FOCUSED: MarketDataDemand = { display: true, data: true };
const BLURRED: MarketDataDemand = { display: false, data: false };
const PREFERENCES = resolveMobilePreferences(DEFAULT_MARKET_SELECTOR_PREFERENCES);
/** 模块级常量：真屏的 deps 由 React Compiler 按成员缓存，跨轮同一引用。 */
const DEPS: MarketListPageDeps = {
  container: "page",
  testIDPrefix: "all-markets",
  activeTarget: null,
  demand: FOCUSED,
  onSelect: () => undefined,
  onToggleFavorite: () => undefined,
  onBadgeInfo: () => undefined,
};
/** 成交额降序 = 数组顺序，All / volume 视图的前 5 因此是前 5 个 coin。 */
const VOLUMES: Readonly<Record<string, string>> = {
  BTC: "9000",
  ETH: "8000",
  SOL: "7000",
  DOGE: "6000",
  AVAX: "5000",
  LINK: "4000",
  ARB: "3000",
};

const COINS = Object.keys(VOLUMES);

function ctxOf(coin: string, markPx = "100"): AssetCtx {
  return {
    markPx,
    prevDayPx: "100",
    funding: "0.0001",
    openInterest: "10",
    dayNtlVlm: VOLUMES[coin] ?? "0",
    oraclePx: markPx,
    midPx: null,
    premium: null,
  };
}

/** 主 DEX 七个市场 + 首帧 ctx；`collateralToken` 缺省 0 = USDC（spot 摆了它的符号）。 */
function createPerpsRuntime(collateralToken = 0): TestPerpsRuntime {
  return createTestPerpsRuntime({
    network: "mainnet",
    markets: COINS.map((coin) => ({ coin, szDecimals: 5, maxLeverage: 40 })),
    assetCtxs: Object.fromEntries(COINS.map((coin) => [coin, ctxOf(coin)])),
    collateralTokens: { "": collateralToken },
  });
}

const USDC_TOKEN = {
  name: "USDC",
  displayName: "USDC",
  index: 0,
  tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
  szDecimals: 8,
  weiDecimals: 8,
  evmContract: null,
  isHyperEvmNative: false,
};

/** 全 dex ctx 推一帧：`overrides` 只改指定 coin 的 markPx（其余 coin 值不变，context 侧复用旧 ctx）。 */
async function pushCtxs(
  runtime: TestPerpsRuntime,
  overrides: Readonly<Record<string, string>> = {},
): Promise<void> {
  await act(async () => {
    runtime.sdk.push("allDexsAssetCtxs", undefined, {
      ctxs: [["", COINS.map((coin) => ctxOf(coin, overrides[coin]))]],
    });
    // ctx feed 按 rAF 合帧：等过一帧再读。
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function listState(result: MarketListRowsResult): MarketListState {
  return {
    rows: result.rows,
    preferences: PREFERENCES,
    searchQuery: "",
    mainTab: PREFERENCES.mainTab,
    strict: PREFERENCES.strict,
    isLoading: result.isLoading,
  };
}

/**
 * 同 All markets 页的形状：一份行快照 + 一页选择 + 页内列表。hook 结果放进元素 props 再从树上读回——
 * 不在渲染期回写外部变量（react-hooks/globals）。
 */
function Probe({ demand }: { readonly demand: MarketDataDemand }) {
  const result = useMarketListRows(demand);
  const [selectionCache] = useState(createTabSelectionCache);
  const selection = selectionCache.select(listState(result), PREFERENCES.mainTab, false);
  return createElement(
    "Probe",
    { result },
    <MarketListRows isActive isLoading={result.isLoading} selection={selection} deps={DEPS} />,
  );
}

async function mount(demand: MarketDataDemand, perps: TestPerpsRuntime = createPerpsRuntime()) {
  const renderer = createRoot();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const runtimes = () => [
    bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
    bindRuntime(perpsRuntimeSlot, perps),
    bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ tokens: [USDC_TOKEN] })),
    bindRuntime(
      outcomeRuntimeSlot,
      createTestOutcomeRuntime(
        mocks.outcomeMetaPending
          ? { info: { outcomeMeta: () => new Promise<never>(() => undefined) } }
          : {},
      ),
    ),
  ];
  const tree = (next: MarketDataDemand) => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={runtimes}>
        <Probe demand={next} />
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  await act(async () => renderer.render(tree(demand)));
  // perp / spot / outcome 元数据查询与首帧 ctx 异步落定，落定后 entries 才是稳定快照，再开始比引用。
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  return {
    perps,
    rerender: (next: MarketDataDemand) => act(async () => renderer.render(tree(next))),
    latest: () => read(renderer.container),
  };
}

function read(container: TestInstance): MarketListRowsResult {
  const probe = container.queryAll((element) => element.type === "Probe")[0];
  return probe?.props["result"] as MarketListRowsResult;
}

function rowOf(result: MarketListRowsResult, coin: string): MarketListRow | undefined {
  return result.rows.find((row) => row.key === `perp:${coin}`);
}

function priceOf(result: MarketListRowsResult, coin = "BTC"): string | null | undefined {
  return rowOf(result, coin)?.display.priceText;
}

beforeEach(() => {
  mocks.outcomeMetaPending = false;
  mocks.getItemType = undefined;
  mocks.selectMarkets.mockClear();
  mocks.rowRenders = [];
});

describe("useMarketListRows display 投影按行增量", () => {
  it("只换一个 perp entry：仅该行新对象、其余行 ===", async () => {
    const screen = await mount(FOCUSED);
    const before = screen.latest();

    await pushCtxs(screen.perps, { ETH: "130" });

    const after = screen.latest();
    expect(after.rows).not.toBe(before.rows);
    expect(rowOf(after, "ETH")).not.toBe(rowOf(before, "ETH"));
    expect(priceOf(after, "ETH")).toBe("130.0");
    for (const coin of ["BTC", "SOL", "DOGE", "AVAX", "LINK", "ARB"]) {
      expect(rowOf(after, coin)).toBe(rowOf(before, coin));
    }
  });

  it("entry 数组都没换（失焦冻结快照即此形）：整表同一引用，零重排", async () => {
    const screen = await mount(FOCUSED);
    const before = screen.latest().rows;
    mocks.selectMarkets.mockClear();

    await screen.rerender(BLURRED);
    await screen.rerender(FOCUSED);

    expect(screen.latest().rows).toBe(before);
    expect(mocks.selectMarkets).not.toHaveBeenCalled();
  });

  it("行渲染：只换一个 entry，只有该行组件重渲", async () => {
    const screen = await mount(FOCUSED);
    // 首屏数据分几拍落定（市场 / ctx / 计价符号），每行都渲染过即可；钉的是之后的增量。
    expect(new Set(mocks.rowRenders).size).toBe(7);
    mocks.rowRenders = [];

    await pushCtxs(screen.perps, { ETH: "130" });

    expect(priceOf(screen.latest(), "ETH")).toBe("130.0");
    expect(mocks.rowRenders).toEqual(["perp:ETH"]);
  });

  it("任一 context 仍在加载 ⇒ isLoading", async () => {
    mocks.outcomeMetaPending = true;
    const screen = await mount(FOCUSED);
    expect(screen.latest().isLoading).toBe(true);
  });
});

describe("useMarketListRows perp 计价后缀", () => {
  it("entry 有 dex 抵押币符号 ⇒ `-USDC`；解析不到 ⇒ 不显示后缀，不臆造 USDC（SIGLA-595）", async () => {
    const screen = await mount(FOCUSED);
    expect(rowOf(screen.latest(), "BTC")?.display.nameSuffix).toBe("-USDC");

    // 抵押 token 7 在 spot token 表里查不到符号。
    const unresolved = await mount(FOCUSED, createPerpsRuntime(7));
    expect(rowOf(unresolved.latest(), "BTC")?.display.nameSuffix).toBeNull();
  });
});

describe("MarketListRows 行回收分池", () => {
  it("列表按行 kind 给 getItemType，perp / spot / outcome 不混在同一回收池", async () => {
    const screen = await mount(FOCUSED);
    const row = rowOf(screen.latest(), "BTC");
    expect(row).toBeDefined();
    expect(mocks.getItemType?.(row as MarketListRow)).toBe("perp");
  });
});
