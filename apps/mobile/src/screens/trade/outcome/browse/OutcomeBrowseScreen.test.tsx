import { act, Fragment, createElement as h } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { OutcomeBrowseScreen } from "./OutcomeBrowseScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// 行情 feed 的展示层按 rAF 合帧（node 环境没有 rAF）：用 setTimeout 驱动，settle 里一并落地。
vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) =>
  setTimeout(() => callback(performance.now()), 0),
);
vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) =>
  clearTimeout(handle),
);

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  present: vi.fn(async () => "confirmed"),
  confirm: vi.fn(),
  cancel: vi.fn(),
  setPendingDirection: vi.fn(),
}));

vi.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  useWindowDimensions: () => ({ width: 390, height: 800, scale: 2, fontScale: 1 }),
}));
vi.mock("react-native-svg", () => ({ default: "Svg", Path: "Path" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@lingui/react", () => {
  const translate = (value: unknown) =>
    typeof value === "string" ? value : ((value as { message?: string }).message ?? "");
  return {
    Trans: ({ message }: { message?: string }) => message ?? null,
    useLingui: () => ({
      t: translate,
      _: translate,
      i18n: { locale: "en", _: translate },
    }),
  };
});
vi.mock("../../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../../platform/navigation/TabBarSpacer", () => ({ TabBarSpacer: () => null }));
vi.mock("../../../../platform/navigation/tabScrollToTop", () => ({
  useTabScrollToTopList: () => ({ current: null }),
}));
vi.mock("../../../../platform/market-picker/outcomeTradeEntry", () => ({
  outcomeDetailHref: (slug: string) => ({
    pathname: "/market/[...coin]",
    params: { coin: [slug] },
  }),
}));
vi.mock("../../../../platform/market-picker/outcomeTradeIntent", () => ({
  setPendingOutcomeDirection: mocks.setPendingDirection,
}));
vi.mock("../../../../platform/clock/useSecondClock", () => ({ useSecondClock: () => Date.now() }));
vi.mock("../../../../platform/auth/AuthGate", () => ({ useAuthedAddress: () => undefined }));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    outcomeYes: "#2ebd85",
    outcomeNo: "#f6465d",
    foreground: "#ffffff",
    fill2: "rgba(120,120,128,0.16)",
    text3: "#888888",
  }),
}));
vi.mock("../useOutcomeOpenOrdersRead", () => ({
  useOutcomeOpenOrdersRead: () => ({ state: "ready", rows: [], retry: undefined }),
}));

vi.mock("../../../../ui", async () => {
  const { capsuleShape } = await vi.importActual<typeof import("../../../../ui/foundation/radius")>(
    "../../../../ui/foundation/radius",
  );
  const { fixedColors } = await vi.importActual<
    typeof import("../../../../ui/foundation/fixedColors")
  >("../../../../ui/foundation/fixedColors");
  type Props = Record<string, unknown> & { readonly children?: unknown };
  const pass = (tag: string) => (props: Props) => h(tag, props, props.children as never);
  return {
    capsuleShape,
    fixedColors,
    // 真 wire 投影出的 recurring 卡带 crypto 标的：图标走 Coin。
    Coin: "Coin",
    Icon: "Icon",
    Skeleton: "Skeleton",
    SkeletonList: pass("SkeletonList"),
    StatePanel: pass("StatePanel"),
    EmptyState: pass("EmptyState"),
    SearchField: pass("SearchField"),
    IconButton: pass("IconButton"),
    SignedText: pass("SignedText"),
    Chip: pass("Chip"),
    SectionTitle: pass("SectionTitle"),
    Sheet: pass("Sheet"),
    SheetHeader: pass("SheetHeader"),
    SheetScrollView: pass("SheetScrollView"),
    sheetBodyListMaxHeight: (height: number) => height + 1,
    Toggle: pass("Toggle"),
    Card: (props: Props) => h("Card", props, props.children as never),
    PillTabs: ({
      options,
      value,
      onChange,
      testID,
    }: {
      options: ReadonlyArray<{ value: string; label: string }>;
      value: string;
      onChange: (next: never) => void;
      testID?: string;
    }) =>
      h(
        Fragment,
        null,
        options.map((option) =>
          h(
            "Pill",
            {
              key: option.value,
              testID: `${testID ?? "pills"}-${option.value}`,
              selected: option.value === value,
              onPress: () => onChange(option.value as never),
            },
            option.label,
          ),
        ),
      ),
    // 假列表：把 header / 每行 / footer 原样摊开（本仓不用 flash-list 官方 mock，同 AllMarkets 测试）。
    FlashList: ({
      data,
      renderItem,
      ListHeaderComponent,
      ListFooterComponent,
      keyExtractor,
    }: {
      data: ReadonlyArray<unknown>;
      renderItem: (info: { item: unknown; index: number; target: string }) => unknown;
      ListHeaderComponent?: unknown;
      ListFooterComponent?: unknown;
      keyExtractor: (item: unknown, index: number) => string;
    }) =>
      h(
        "FlashList",
        null,
        ListHeaderComponent as never,
        data.map((item, index) =>
          h(
            Fragment,
            { key: keyExtractor(item, index) },
            renderItem({ item, index, target: "cell" }) as never,
          ),
        ),
        ListFooterComponent as never,
      ),
    useSheet: () => ({ present: mocks.present, confirm: mocks.confirm, cancel: mocks.cancel }),
  };
});

type Category = "economics" | "crypto" | "sports";

interface CardSpec {
  /** 市场 id：question → questionId，binary → standalone outcomeId；身份键 `question:<id>` / `standalone:<id>`。 */
  readonly id: number;
  readonly title: string;
  readonly category: Category;
  /** 选择器 / 卡片展示的 24h 量 = 全部结果两侧合计。 */
  readonly volume: string;
  /** 排序 / Hero 口径的 24h 量 = 各结果 Yes 侧之和；缺省同 `volume`（No 侧 0）。 */
  readonly feedVolume?: string;
  /** Yes 侧 mark（= 领先项概率）。 */
  readonly leading: string;
  /** 距今多少 ms 结算（recurring `expiry`，UTC 分钟粒度）。 */
  readonly settlesInMs?: number;
  readonly binary?: boolean;
}

/** `metadata=category:` 声明分类；crypto 走 recurring 判据（description 带 class + underlying）。 */
function descriptionOf(spec: CardSpec): string {
  const expiry =
    spec.settlesInMs === undefined
      ? ""
      : `|expiry:${new Date(Date.now() + spec.settlesInMs)
          .toISOString()
          .replace(/[-:]/g, "")
          .replace("T", "-")
          .slice(0, 13)}`;
  return spec.category === "crypto"
    ? `class:priceBinary|underlying:BTC${expiry}`
    : `metadata=category:${spec.category}${expiry}`;
}

/** question 市场的唯一具名结果 outcome id（Yes coin = `#<id*10>`）。 */
const namedOutcomeOf = (spec: CardSpec) => spec.id * 10 + 3;
const outcomeIdOf = (spec: CardSpec) => (spec.binary === true ? spec.id : namedOutcomeOf(spec));

/** 规格 → `outcomeMeta` wire（真 hook 投影出卡片）。 */
function metaOf(specs: ReadonlyArray<CardSpec>) {
  const sides = [{ name: "Yes" }, { name: "No" }];
  return {
    outcomes: specs.flatMap((spec) =>
      spec.binary === true
        ? [
            {
              outcome: spec.id,
              name: spec.title,
              description: descriptionOf(spec),
              sideSpecs: sides,
            },
          ]
        : [{ outcome: namedOutcomeOf(spec), name: "Increase", description: "", sideSpecs: sides }],
    ),
    questions: specs
      .filter((spec) => spec.binary !== true)
      .map((spec) => ({
        question: spec.id,
        name: spec.title,
        description: descriptionOf(spec),
        namedOutcomes: [namedOutcomeOf(spec)],
        settledNamedOutcomes: [],
        fallbackOutcome: spec.id * 10 + 9,
      })),
  };
}

/** 规格 → WS 市场数据帧：Yes / No mark 与两侧 24h 量。 */
function marketDataOf(specs: ReadonlyArray<CardSpec>) {
  const ctxs = specs.flatMap((spec) => {
    const yes = `#${outcomeIdOf(spec) * 10}`;
    const no = `#${outcomeIdOf(spec) * 10 + 1}`;
    const feed = Number(spec.feedVolume ?? spec.volume);
    return [
      { coin: yes, markPx: spec.leading, dayNtlVlm: String(feed), circulatingSupply: "0" },
      {
        coin: no,
        markPx: String(1 - Number(spec.leading)),
        dayNtlVlm: String(Number(spec.volume) - feed),
        circulatingSupply: "0",
      },
    ];
  });
  return { ctxs, mids: Object.fromEntries(ctxs.map((ctx) => [ctx.coin, ctx.markPx])) };
}

const universe: {
  specs: ReadonlyArray<CardSpec>;
  load: "ready" | "loading" | "error";
  outcomeMeta: (...args: never[]) => unknown;
} = { specs: [], load: "ready", outcomeMeta: vi.fn() };

function byTestId(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

function textOf(element: TestInstance): string {
  return element.children
    .map((child) => (typeof child === "string" ? child : textOf(child)))
    .join("");
}

function byTestIdPrefix(container: TestInstance, prefix: string): TestInstance[] {
  return container.queryAll(
    (element) =>
      typeof element.props.testID === "string" && element.props.testID.startsWith(prefix),
  );
}

/** 让 React Query 的通知批（setTimeout 0）与 WS 合帧落地。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function renderScreen() {
  const { specs, load } = universe;
  universe.outcomeMeta = vi.fn(() =>
    load === "loading"
      ? new Promise<never>(() => undefined)
      : load === "error"
        ? Promise.reject(new Error("outcomeMeta failed"))
        : Promise.resolve(metaOf(specs)),
  );
  const subscriptions = new FakeSubscriptionClient();
  const runtime = createTestOutcomeRuntime({
    subscriptions,
    info: { outcomeMeta: universe.outcomeMeta },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      h(
        QueryClientProvider,
        { client: queryClient },
        h(
          RuntimeRegistryProvider,
          { create: () => [bindRuntime(outcomeRuntimeSlot, runtime)] },
          h(OutcomeBrowseScreen),
        ),
      ),
    ),
  );
  // 订阅异步建立：先让 meta / WS 订阅落地再推帧。
  await settle();
  const { ctxs, mids } = marketDataOf(specs);
  await act(async () => {
    subscriptions.push("spotAssetCtxs", undefined, ctxs);
    subscriptions.push("allMids", undefined, { mids });
  });
  await settle();
  return renderer;
}

describe("OutcomeBrowseScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    universe.specs = [];
    universe.load = "ready";
  });

  it("meta 加载中铺卡片骨架，不提前印空态", async () => {
    universe.load = "loading";
    const renderer = await renderScreen();
    expect(byTestId(renderer.container, "outcome-browse-loading")).toHaveLength(1);
    expect(byTestId(renderer.container, "outcome-browse-empty")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("读失败给重试，重试调 refetch", async () => {
    universe.load = "error";
    const renderer = await renderScreen();
    const [error] = byTestId(renderer.container, "outcome-browse-error");
    expect(error).toBeDefined();
    expect(universe.outcomeMeta).toHaveBeenCalledOnce();
    await act(async () => (error?.props.onRetry as () => void)());
    // 重试 = 重新拉 meta（真 refetch）。
    expect(universe.outcomeMeta).toHaveBeenCalledTimes(2);
    await act(async () => renderer.unmount());
  });

  it("All 视图：Hero + 即将到期横滑 + 分类分段卡片", async () => {
    universe.specs = [
      { id: 1, title: "FOMC", category: "economics", volume: "189600", leading: "0.77" },
      {
        id: 2,
        title: "BTC above 100k",
        category: "crypto",
        volume: "5000",
        leading: "0.61",
        settlesInMs: 3_600_000,
        binary: true,
      },
    ];
    const renderer = await renderScreen();

    // Hero 轮播两张：即将到期 + 成交量最高（去重后不同市场）。
    expect(byTestIdPrefix(renderer.container, "outcome-browse-hero-")).toHaveLength(2);
    expect(byTestId(renderer.container, "outcome-browse-ending-standalone:2")).toHaveLength(1);
    // 两个分类各一段（空分类不出现）。
    expect(byTestId(renderer.container, "outcome-browse-card-question:1")).toHaveLength(1);
    expect(byTestId(renderer.container, "outcome-browse-card-standalone:2")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("单分类视图：不再分段，头部印市场数与排序", async () => {
    universe.specs = [
      { id: 1, title: "FOMC", category: "economics", volume: "189600", leading: "0.77" },
      { id: 3, title: "CPI", category: "economics", volume: "900", leading: "0.2" },
    ];
    const renderer = await renderScreen();
    await act(async () =>
      byTestId(renderer.container, "outcome-browse-category-economics")[0]?.props.onPress(),
    );

    expect(byTestIdPrefix(renderer.container, "outcome-browse-hero-")).toHaveLength(0);
    expect(byTestId(renderer.container, "outcome-browse-ending-question:3")).toHaveLength(0);
    expect(byTestId(renderer.container, "outcome-browse-card-question:1")).toHaveLength(1);
    expect(byTestId(renderer.container, "outcome-browse-card-question:3")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("卡片成交量 chip 用全部结果两侧合计：side 0 无量也不显示 $0（SIGLA-2175）", async () => {
    universe.specs = [
      {
        id: 1,
        title: "FOMC",
        category: "economics",
        volume: "5000",
        feedVolume: "0",
        leading: "0.77",
      },
    ];
    const renderer = await renderScreen();
    await act(async () =>
      byTestId(renderer.container, "outcome-browse-category-economics")[0]?.props.onPress(),
    );

    const [cardNode] = byTestId(renderer.container, "outcome-browse-card-question:1");
    expect(textOf(cardNode!)).toContain("$5.0K Vol");
    expect(textOf(cardNode!)).not.toContain("$0 Vol");
    await act(async () => renderer.unmount());
  });

  it("搜索无命中 → 空态 + 清筛选回到列表", async () => {
    universe.specs = [
      { id: 1, title: "FOMC", category: "economics", volume: "189600", leading: "0.77" },
    ];
    const renderer = await renderScreen();
    await act(async () =>
      byTestId(renderer.container, "outcome-browse-search-toggle")[0]?.props.onPress(),
    );
    const [search] = byTestId(renderer.container, "outcome-browse-search");
    await act(async () => search?.props.onChangeText("zzz"));

    const [empty] = byTestId(renderer.container, "outcome-browse-filter-empty");
    expect(empty).toBeDefined();
    await act(async () => (empty?.props.action as { onPress: () => void }).onPress());
    expect(byTestId(renderer.container, "outcome-browse-card-question:1")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("概率胶囊 → 详情并投递 buy 方向意图", async () => {
    universe.specs = [
      { id: 1, title: "FOMC", category: "economics", volume: "189600", leading: "0.77" },
    ];
    const renderer = await renderScreen();
    // 胶囊按结果的 Yes coin 标识（question #1 唯一具名结果 #13 → `#130`），slug = question 前缀 + 结果 + 侧。
    await act(async () =>
      byTestId(renderer.container, "outcome-browse-pill-#130")[0]?.props.onPress(),
    );

    expect(mocks.setPendingDirection).toHaveBeenCalledWith("fomc-increase-yes", "buy");
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/market/[...coin]",
      params: { coin: ["fomc-increase-yes"] },
    });
    await act(async () => renderer.unmount());
  });

  it("零成交市场默认隐藏，空态可就地打开", async () => {
    universe.specs = [{ id: 4, title: "Quiet", category: "sports", volume: "0", leading: "0.3" }];
    const renderer = await renderScreen();
    const [hidden] = byTestId(renderer.container, "outcome-browse-hidden-empty");
    expect(hidden).toBeDefined();
    await act(async () => (hidden?.props.action as { onPress: () => void }).onPress());
    expect(byTestId(renderer.container, "outcome-browse-card-question:4")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("筛选图标打开自持的筛选 sheet", async () => {
    const renderer = await renderScreen();
    await act(async () =>
      byTestId(renderer.container, "outcome-browse-filter")[0]?.props.onPress(),
    );
    expect(mocks.present).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});
