// 持仓卡累计 Funding 的渲染 / 接线证据（SIGLA-509）：逐行取各自 `Position.cumFunding.sinceOpen`，
// 不依赖 mark、不依赖当前选中市场，账户快照换帧后跟随更新。
// 投影本身（符号翻转 / 2dp / tone 判别）归 perps `fundingCellDisplay`，此处只证「壳接对了线」。
// 另证持仓卡市场身份的切市场入口（SIGLA-507）：逐行绑本行 canonical coin + a11y 契约。
// 再另证持仓卡对共享隐私偏好的响应（ADR-0137）：遮 PnL/ROE 的值、符号、百分比与方向色，
// 同卡的 Size / 保证金 / 强平价 / Funding 等非盈亏格不受影响。
// 再另证逐行仓位分享入口（SIGLA-508）：逐行冻结快照、隐私门与 a11y 契约。
// 另证行内杠杆标签的 Adjust Leverage 入口（SIGLA-510）：逐行绑本行 canonical coin、先过统一写
// 入口门再挂 sheet、门不放行就什么都不做、a11y 契约、且开 sheet 绝不切 active market。
// 最后另证 Account 宿主（SIGLA-1064）：同一份装配只换外壳——两面、只点按、无 active-market 过滤与
// History 入口、市场名去向由宿主给；Trade 宿主行为不回退。
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { perpsRuntimeSlot, type AssetCtx } from "@sigla/perps";
import {
  AccountSummary,
  activePerpMarketStore,
  clearinghouseStateWireOf,
  createTestPerpsRuntime,
  PerpMarket,
  Position,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";
import { setPositionSizeUnit } from "@sigla/trade-settings";

import { PositionsOrdersPanel } from "./PositionsOrdersPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  hideBalances: vi.fn(() => false),
  // 统一写入口门（ADR-0058）：默认放行；拦截用例把它翻成 { ran: false }。
  /** 写意图门的 guard：真 `useTradingWriteEntryAction` 每次 run 经它裁决一次，true = 放行。 */
  entryGuard: vi.fn<() => boolean>(() => true),
  // 面板自持的动作 sheet（`useSheetWith`）：present 收到的主体即「打开了哪张、带什么参数」。
  presentActionSheet: vi.fn(async () => ({ status: "confirmed" as const, value: undefined })),
  cancelActionSheet: vi.fn(),
  // 挂单投影的可见行（跨 Perps / Spot / Outcomes）；默认空，Account 宿主用例按需覆盖。
  openOrderRows: [] as unknown[],
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
/** 展开 ICU 单花括号占位符：Lingui 运行时会做，mock 不做的话 a11y 名断言只能看到 `{market}`。 */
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
vi.mock("@lingui/react", () => ({
  Trans: "Trans",
  useLingui: () => ({ _: translate, i18n: { _: translate } }),
}));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useSkipReverseConfirm: () => false,
  // Hide balances 用真值（由各用例经 mocks.hideBalances 驱动），证明卡片读的是共享偏好而非本地态。
  useHideBalances: () => mocks.hideBalances(),
}));
vi.mock("../twapTerminateActions", () => ({ useTwapTerminateActions: () => vi.fn() }));
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
}));
// SwipeTabs 的替身：只保留「tab 触发器 + 当前面的 right + 当前面的内容」这三样可断言的结构。
// 横滑手势、指示条几何与 pager 高度归 SwipeTabs 自己的用例（src/ui/patterns/swipe-tabs/SwipeTabs.test.tsx）。
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../ui/primitives/button/Button")),
  IconButton: ({
    testID,
    onPress,
    accessibilityLabel,
  }: {
    testID?: string;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => createElement("Pressable", { testID, onPress, accessibilityLabel }),
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../ui/foundation/toneClass")>(
    "../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../ui/trading/signed-text/SignedText")>(
    "../../../ui/trading/signed-text/SignedText",
  )),
  // 生命周期归 `useSheetWith` / `Sheet` 自己的用例（ui/infra/sheet）；这里只看面板交出的主体。
  useSheetWith: () => ({
    controller: { present: vi.fn(), confirm: vi.fn(), cancel: mocks.cancelActionSheet },
    subject: null,
    present: mocks.presentActionSheet,
  }),
  ...(await vi.importActual("../../../ui/primitives/grid-cell/GridCell")),
  ...(await vi.importActual("../../../ui/primitives/card-button/CardButton")),
  // 勾选方框原语（纯视觉）：本文件只关心勾选态，替身把它降成一个带 checked 的节点。
  Checkbox: "Checkbox",
  Coin: "Coin",
  Tag: "Tag",
  // Account 宿主（SIGLA-1064）只点按切换：LineTabs 降成宿主节点，断言它收到的选项 / 回调即可。
  LineTabs: "LineTabs",
  // Account 宿主的空态原语：降成宿主节点，断言它收到的文案即可。
  EmptyState: "EmptyState",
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
vi.mock("./PositionActionSheet", () => ({ PositionActionSheet: "PositionActionSheet" }));
vi.mock("../OpenOrdersSection", () => ({ OpenOrdersSection: "OpenOrdersSection" }));
// 挂单区的读装配（偏好 + 跨 context 行）自成一体，本文件只测持仓区 → 给一份空投影替身。
vi.mock("../useOpenOrdersProjection", () => ({
  useOpenOrdersProjection: () => ({
    values: { type: "all", side: "all", market: "all", ordering: null },
    projection: {
      visibleRows: mocks.openOrderRows,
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
  }),
}));
vi.mock("../useMobileCancelFeedback", () => ({ useMobileCancelFeedback: () => ({}) }));
vi.mock("./useMobileOrderSubmit", () => ({ useMobileOrderSubmit: () => ({}) }));

function perpMarket(coin: string, assetIndex: number, szDecimals: number): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex,
    szDecimals,
    maxLeverage: 20,
    onlyIsolated: false,
    isDelisted: false,
  });
}

const sol = perpMarket("SOL", 0, 2);
const btc = perpMarket("BTC", 1, 5);
const tsla = new PerpMarket({
  coin: "xyz:TSLA",
  assetIndex: 110_001,
  szDecimals: 3,
  maxLeverage: 10,
  onlyIsolated: true,
  isDelisted: false,
  perpDex: "xyz",
});

/** HIP-3 `xyz` DEX 的账户切片：独立保证金账户，只含 `xyz:TSLA` 逐仓多 0.04。 */
function xyzDex(): { dex: string; account: AccountSummary } {
  return {
    dex: "xyz",
    account: new AccountSummary({
      address: ADDRESS,
      accountValue: "20",
      totalMarginUsed: "17.2",
      withdrawable: "0",
      positions: [
        new Position({
          coin: "xyz:TSLA",
          signedSize: "0.04",
          entryPrice: "430",
          leverage: 10,
          marginMode: "isolated",
          marginUsed: "1.72",
        }),
      ],
    }),
  };
}

const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;

/**
 * SOL = HL 正（已付）、BTC = HL 负（已收）、ETH = wire 缺字段（实体归零）。
 * BTC 同时是「无 mark」样本：mark 缺席不得影响 Funding。
 *
 * `marginUsed` 也按同一分工铺样本（SIGLA-725）：SOL 带半位尾数（判 rounding 方向）、
 * BTC 带千位量级且无 mark（判千分位 + 不吃 mark 依赖）、ETH 缺字段（判零值降级）。
 */
function accountWith(solFunding: string): AccountSummary {
  return new AccountSummary({
    address: ADDRESS,
    accountValue: "10000",
    totalMarginUsed: "500",
    withdrawable: "9500",
    positions: [
      new Position({
        coin: "SOL",
        signedSize: "10",
        entryPrice: "200",
        leverage: 20,
        marginMode: "cross",
        cumFunding: { allTime: solFunding, sinceOpen: solFunding, sinceChange: solFunding },
        // HL testnet 实测形态的半位尾数：HALF_UP → 7.80，FLOOR → 7.79。
        // 同时远离 initialMargin（10 × 200 ÷ 20 = 100），两个口径一眼可分。
        marginUsed: "7.797796",
      }),
      new Position({
        coin: "BTC",
        signedSize: "-0.1",
        entryPrice: "60000",
        leverage: 20,
        marginMode: "cross",
        cumFunding: { allTime: "-42.09", sinceOpen: "-42.09", sinceChange: "-42.09" },
        marginUsed: "1135.755",
      }),
      new Position({
        coin: "ETH",
        signedSize: "1",
        entryPrice: "3000",
        leverage: 20,
        marginMode: "cross",
      }),
    ],
  });
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

/** 本壳的涨跌 / 中性 token（其余是排版类，断言只看颜色）。 */
const TONE_TOKENS = ["text-long", "text-short", "text-text-3", "text-foreground"];

/** Funding 单元格的值文本 + 实际落到值上的颜色 token。 */
function fundingCell(container: TestInstance, coin: string): { text: string; colorClass: string } {
  const cell = getByTestId(container, `position-funding-${coin}`);
  const valueText = cell.queryAll(
    (element) => element.type === "Text" && typeof element.props.children === "string",
  )[1];
  if (valueText === undefined) throw new Error(`Missing funding value text: ${coin}`);
  const classes = String(valueText.props.className ?? "").split(" ");
  return {
    text: String(valueText.props.children),
    colorClass: classes.find((name) => TONE_TOKENS.includes(name)) ?? "",
  };
}

/**
 * 本例的 perps 摆设（各 describe 的 beforeEach 按需改）：主 DEX 账户帧 / HIP-3 切片 / 逐 coin mark /
 * 交易页停在哪个市场。持仓、mark、挂单都走真 hook——fake perps runtime 在订阅建立后按这份摆设推帧。
 */
const seed = {
  account: undefined as AccountSummary | undefined,
  hip3: [] as Array<{ dex: string; account: AccountSummary }>,
  marks: (_coin: string): string | undefined => undefined,
  activeMarket: undefined as PerpMarket | undefined,
};

const MARK_COINS = ["SOL", "BTC", "ETH", "xyz:TSLA"] as const;

function ctxWithMark(markPx: string): AssetCtx {
  return {
    dayNtlVlm: "0",
    funding: "0",
    openInterest: "0",
    prevDayPx: markPx,
    markPx,
    midPx: null,
    oraclePx: markPx,
    premium: null,
  };
}

function seededMarks(): Record<string, AssetCtx> {
  return Object.fromEntries(
    MARK_COINS.flatMap((coin) => {
      const mark = seed.marks(coin);
      return mark === undefined ? [] : [[coin, ctxWithMark(mark)]];
    }),
  );
}

function seededClearinghouseStates(): Array<readonly [string, unknown]> {
  return [
    ...(seed.account === undefined ? [] : [["", clearinghouseStateWireOf(seed.account)] as const]),
    ...seed.hip3.map(({ dex, account }) => [dex, clearinghouseStateWireOf(account)] as const),
  ];
}

/**
 * 切市场入口走真 `selectPerpMarket`：订阅进程级 active-market store 记下每次真切换
 * （等值 no-op 归 store，不记）。摆「交易页停在哪」本身也会写 store，摆完再清零。
 */
const selected: string[] = [];
activePerpMarketStore.subscribe(({ coin }) => {
  if (coin !== null) selected.push(coin);
});

/** 本次挂载共用的 runtime：首个 `withSpot` 按当时的摆设造，换帧走 {@link rerenderPanel}。 */
/** 抵押币符号经真 spot token 目录反查。 */
const SPOT_TOKENS: SpotTokenMetadata[] = [
  [0, "USDC"],
  [1452, "USDH"],
].map(([index, displayName]) => ({
  name: String(displayName),
  displayName: String(displayName),
  index: Number(index),
  tokenId: `0x${Number(index).toString(16).padStart(32, "0")}`,
  szDecimals: 2,
  weiDecimals: 8,
  evmContract: null,
  isHyperEvmNative: false,
}));

let runtime: TestPerpsRuntime | undefined;

function currentRuntime(): TestPerpsRuntime {
  if (runtime !== undefined) return runtime;
  runtime = createTestPerpsRuntime({
    // 持仓所属 dex 抵押币（SIGLA-1312）：主 DEX 恒 USDC（index 0），HIP-3 `xyz` 是 USDH（1452）。
    collateralTokens: { xyz: 1452 },
    markets: [
      { coin: "SOL", szDecimals: 2 },
      { coin: "BTC", szDecimals: 5 },
      { coin: "ETH", szDecimals: 4 },
      { coin: "DOGE", szDecimals: 0 },
      {
        coin: "xyz:TSLA",
        szDecimals: 3,
        maxLeverage: 10,
        onlyIsolated: true,
        perpDex: "xyz",
      },
    ],
    assetCtxs: seededMarks(),
    address: ADDRESS,
    clearinghouseStates: seededClearinghouseStates(),
    // 行内 TP/SL 摘要的原始挂单源：本文件不摆挂单。
    openOrders: [],
    twapStates: [],
    // 开杠杆 sheet 前先预取该 coin 的权威额度帧（activeAssetData）：摆好，免得预取白等满超时。
    frames: MARK_COINS.map((coin) => ({
      method: "activeAssetData",
      params: { user: ADDRESS, coin },
      data: {
        user: ADDRESS,
        coin,
        leverage: { type: "cross", value: 20 },
        availableToTrade: ["0", "0"],
        maxTradeSzs: ["0", "0"],
        markPx: "0",
      },
    })),
  });
  activePerpMarketStore.setState({
    coin: seed.activeMarket?.coin ?? null,
    intent: "push",
  });
  selected.length = 0;
  return runtime;
}

beforeEach(() => {
  seed.account = undefined;
  seed.hip3 = [];
  seed.marks = () => undefined;
  seed.activeMarket = undefined;
  runtime = undefined;
  activePerpMarketStore.setState({ coin: null, intent: "push" });
  selected.length = 0;
});

/** 订阅在微任务里建立、首帧随后推到；行情 / 账户 feed 按 rAF 合帧，多等几帧让展示层落盘。 */
async function settle() {
  for (let frame = 0; frame < 3; frame += 1) {
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  }
}

/** 摆设换帧（账户快照 / mark 变了）：按当前摆设推新帧，再按同一棵树重渲。 */
async function rerenderPanel(renderer: ReturnType<typeof createRoot>) {
  const sdk = currentRuntime().sdk;
  act(() => {
    sdk.push(
      "allDexsClearinghouseState",
      { user: ADDRESS },
      { user: ADDRESS, clearinghouseStates: seededClearinghouseStates() },
    );
    for (const [coin, ctx] of Object.entries(seededMarks())) {
      sdk.push("activeAssetCtx", { coin }, { coin, ctx });
    }
  });
  await act(async () => renderer.render(withSpot(<PositionsOrdersPanel address={ADDRESS} />)));
  await settle();
}

/** 现货市场表走真 `useSpotMarkets`：fake runtime 给空 universe（本面不展示现货行）。 */
function withSpot(element: ReactElement): ReactElement {
  const perps = currentRuntime();
  return (
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ tokens: SPOT_TOKENS })),
          bindRuntime(perpsRuntimeSlot, perps),
        ]}
      >
        <TradingWriteIntentAdapterProvider
          gateKind="Ready"
          guard={mocks.entryGuard}
          requestEnableTrading={() => undefined}
          connect={() => undefined}
        >
          {element}
        </TradingWriteIntentAdapterProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

async function renderPanel() {
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  await act(async () => renderer.render(withSpot(<PositionsOrdersPanel address={ADDRESS} />)));
  await settle();
  return renderer;
}

// Strategy (n) 含名下活跃的实盘策略部署（SIGLA-2055）：行的内容与点击见 StrategySection.test.tsx。
describe("PositionsOrdersPanel Strategy 计数含实盘部署", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed.account = accountWith("0.02");
    seed.marks = () => "205";
  });

  it("没有算法单、一个实盘部署：Strategy (1)；不传则 Strategy (0)", async () => {
    const live = {
      deploymentId: "d-1",
      scriptId: "s-1",
      coin: "BTC",
      direction: null,
      scriptName: "RSI Dip Buyer",
      versionNumber: 3,
    };
    const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
    await act(async () =>
      renderer.render(
        withSpot(<PositionsOrdersPanel address={ADDRESS} liveDeployments={[live]} />),
      ),
    );
    expect(getByTestId(renderer.container, "panel-tab-strategy").props.label).toBe("Strategy (1)");

    const bare = await renderPanel();
    expect(getByTestId(bare.container, "panel-tab-strategy").props.label).toBe("Strategy (0)");
  });
});

// 只看当前市场（SIGLA-774）——**只管持仓区**。挂单区早已有 `Market: Active` 过滤
// （account-activity 共享偏好，跨面持久化），再挂一个语义重合的开关就是第二个真相源。
describe("PositionsOrdersPanel 只看当前市场", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed.account = accountWith("0.02");
    seed.marks = () => "205";
    seed.activeMarket = btc;
  });

  function toggle(container: TestInstance) {
    return getByTestId(container, "positions-only-active-market");
  }

  function coinRows(container: TestInstance, coin: string) {
    return container.queryAll((e) => e.props.testID === `position-market-${coin}`);
  }

  it("默认不过滤：三行持仓都在", async () => {
    const renderer = await renderPanel();

    for (const coin of ["SOL", "BTC", "ETH"])
      expect(coinRows(renderer.container, coin)).toHaveLength(1);

    await act(async () => renderer.unmount());
  });

  it("勾上后只剩当前市场那一行", async () => {
    const renderer = await renderPanel();

    await act(async () => toggle(renderer.container).props.onPress());

    expect(coinRows(renderer.container, "BTC")).toHaveLength(1);
    expect(coinRows(renderer.container, "SOL")).toHaveLength(0);
    expect(coinRows(renderer.container, "ETH")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  // 视图态，不是交易偏好：跨会话记住会让用户下次打开以为仓位丢了。重挂即复位。
  it("重新挂载后复位成不过滤（纯视图态，不持久化）", async () => {
    const renderer = await renderPanel();
    await act(async () => toggle(renderer.container).props.onPress());
    await act(async () => renderer.unmount());

    const remounted = await renderPanel();
    for (const coin of ["SOL", "BTC", "ETH"])
      expect(coinRows(remounted.container, coin)).toHaveLength(1);

    await act(async () => remounted.unmount());
  });

  // 当前市场没有持仓时勾上会得到空列表——诚实结果，不是 bug；但入口本身不能消失，
  // 否则用户无从解释「我其它仓位去哪了」。
  it("当前市场无持仓时仍留着入口，列表走空态", async () => {
    seed.activeMarket = perpMarket("DOGE", 9, 0);
    const renderer = await renderPanel();

    await act(async () => toggle(renderer.container).props.onPress());

    toggle(renderer.container);
    expect(coinRows(renderer.container, "SOL")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("未登录时不出这个入口（没有可过滤的行）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
    await act(async () => renderer.render(withSpot(<PositionsOrdersPanel address={undefined} />)));

    expect(
      renderer.container.queryAll((e) => e.props.testID === "positions-only-active-market"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });
});

// HIP-3 持仓（SIGLA-1076）：主 DEX 摘要看不到 `xyz:*` 仓位，面板改吃全 DEX 持仓读。
describe("PositionsOrdersPanel HIP-3 持仓", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed.account = accountWith("0.02");
    seed.hip3 = [xyzDex()];
    seed.marks = (coin: string) => (coin === "xyz:TSLA" ? "440" : "205");
  });
  afterEach(() => {
    seed.hip3 = [];
  });

  function coinRows(container: TestInstance, coin: string) {
    return container.queryAll((e) => e.props.testID === `position-market-${coin}`);
  }

  it("HIP-3 仓与主 DEX 仓同列，计数含它；PnL 按自己 DEX 的切片与 mark 算", async () => {
    const renderer = await renderPanel();

    for (const coin of ["SOL", "BTC", "ETH", "xyz:TSLA"])
      expect(coinRows(renderer.container, coin)).toHaveLength(1);
    // 0.04 × (440 − 430) = +$0.40
    expect(pnlCell(renderer.container, "xyz:TSLA").lines[0]).toContain("+$0.40");

    await act(async () => renderer.unmount());
  });

  it("停在 HIP-3 市场勾「只看当前市场」：只剩该 HIP-3 行", async () => {
    seed.activeMarket = tsla;
    const renderer = await renderPanel();

    await act(async () =>
      getByTestId(renderer.container, "positions-only-active-market").props.onPress(),
    );

    expect(coinRows(renderer.container, "xyz:TSLA")).toHaveLength(1);
    for (const coin of ["SOL", "BTC", "ETH"])
      expect(coinRows(renderer.container, coin)).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("Size 切 quote 单位：主 DEX 仓显示 USDC，HIP-3 仓显示所属 dex 的抵押币符号（SIGLA-1312）", async () => {
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "position-size-SOL").props.onPress());

    expect(cellTexts(renderer.container, "position-size-SOL")[0]).toBe("Size (USDC)");
    expect(cellTexts(renderer.container, "position-size-xyz:TSLA")[0]).toBe("Size (USDH)");

    setPositionSizeUnit("base");
    await act(async () => renderer.unmount());
  });
});

describe("PositionsOrdersPanel 持仓卡累计 Funding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed.account = accountWith("0.02");
    // BTC 无 mark：验证 Funding 不吃 mark 依赖（SOL/ETH 有 mark 作对照组）。
    seed.marks = (coin: string) => (coin === "SOL" ? "205" : coin === "ETH" ? "3100" : undefined);
  });

  it("逐行取各自 cumFunding.sinceOpen：HL 正=已付显负跌色、HL 负=已收显正涨色，不串币", async () => {
    const renderer = await renderPanel();

    expect(fundingCell(renderer.container, "SOL")).toEqual({
      text: "-$0.02",
      colorClass: "text-short",
    });
    expect(fundingCell(renderer.container, "BTC")).toEqual({
      text: "$42.09",
      colorClass: "text-long",
    });
    await act(async () => renderer.unmount());
  });

  it("无 mark 的行照样显示 Funding（同卡的 mark 派生格才降级为 —）", async () => {
    const renderer = await renderPanel();

    expect(fundingCell(renderer.container, "BTC").text).toBe("$42.09");
    await act(async () => renderer.unmount());
  });

  it("wire 缺 cumFunding → -$0.00 中性色，不出 — / NaN", async () => {
    const renderer = await renderPanel();

    expect(fundingCell(renderer.container, "ETH")).toEqual({
      text: "-$0.00",
      colorClass: "text-text-3",
    });
    await act(async () => renderer.unmount());
  });

  it("账户 clearinghouseState 换帧后对应行的 Funding 跟随更新", async () => {
    const renderer = await renderPanel();
    expect(fundingCell(renderer.container, "SOL").text).toBe("-$0.02");

    seed.account = accountWith("-1.5");
    await rerenderPanel(renderer);

    expect(fundingCell(renderer.container, "SOL")).toEqual({
      text: "$1.50",
      colorClass: "text-long",
    });
    // 换帧不影响其它币种。
    expect(fundingCell(renderer.container, "BTC").text).toBe("$42.09");
    await act(async () => renderer.unmount());
  });
});

/** 保证金格的标签与值（label 后的调保证金 ⊕ 是图标不是 Text，天然落在读数之外）。 */
function marginCell(container: TestInstance, coin: string): { label: string; value: string } {
  const cell = getByTestId(container, `position-margin-${coin}`);
  const texts = cell.queryAll(
    (element) => element.type === "Text" && typeof element.props.children === "string",
  );
  return {
    label: String(texts[0]?.props.children ?? ""),
    value: String(texts[1]?.props.children ?? ""),
  };
}

/** 单仓账户帧：逐仓 / 全仓与 `marginUsed` 逐例可调，用来隔离标签与铅笔门控。 */
function singlePositionAccount(fields: {
  marginMode: "cross" | "isolated";
  marginUsed?: string;
}): AccountSummary {
  return new AccountSummary({
    address: ADDRESS,
    accountValue: "10000",
    totalMarginUsed: "500",
    withdrawable: "9500",
    positions: [
      new Position({
        coin: "SOL",
        signedSize: "10",
        entryPrice: "200",
        leverage: 20,
        ...fields,
      }),
    ],
  });
}

describe("PositionsOrdersPanel 持仓卡 Margin（SIGLA-725）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed.account = accountWith("0.02");
    seed.marks = (coin: string) => (coin === "SOL" ? "205" : coin === "ETH" ? "3100" : undefined);
  });

  it("渲 HL 权威 marginUsed，不是入场价派生的 initialMargin，且走持仓展示契约", async () => {
    const renderer = await renderPanel();

    // 7.797796 一串同时钉死两件事：
    //   · 取的是快照字段——initialMargin = |10| × 200 ÷ 20 = 100，差着两个量级；
    //   · 走 HALF_UP 的持仓契约——quote 默认的 FLOOR 会渲 7.79，与官方 HL 差一分。
    expect(marginCell(renderer.container, "SOL").value).toBe("$7.80");
    await act(async () => renderer.unmount());
  });

  it("无 mark 的行照样出值（marginUsed 不吃 mark 依赖）", async () => {
    const renderer = await renderPanel();

    expect(marginCell(renderer.container, "BTC").value).toBe("$1,135.76");
    await act(async () => renderer.unmount());
  });

  it("快照缺 marginUsed → — 而不是 0.00", async () => {
    const renderer = await renderPanel();

    expect(marginCell(renderer.container, "ETH").value).toBe("—");
    await act(async () => renderer.unmount());
  });

  it("账户 clearinghouseState 换帧后 Margin 跟随更新（marginUsed 本就逐 tick 变）", async () => {
    const renderer = await renderPanel();
    expect(marginCell(renderer.container, "SOL").value).toBe("$7.80");

    seed.account = singlePositionAccount({ marginMode: "cross", marginUsed: "8.126796" });
    await rerenderPanel(renderer);

    expect(marginCell(renderer.container, "SOL").value).toBe("$8.13");
    await act(async () => renderer.unmount());
  });

  it("全仓 `Margin` 且无铅笔入口", async () => {
    const renderer = await renderPanel();

    expect(marginCell(renderer.container, "SOL").label).toBe("Margin");
    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "position-adjust-margin-SOL",
      ),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("逐仓 `Margin` 且保留铅笔入口（与调保证金 sheet 同源同口径）", async () => {
    seed.account = singlePositionAccount({ marginMode: "isolated", marginUsed: "7.797796" });
    const renderer = await renderPanel();

    expect(marginCell(renderer.container, "SOL")).toEqual({
      label: "Margin",
      value: "$7.80",
    });
    expect(getByTestId(renderer.container, "position-adjust-margin-SOL")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("逐仓但 marginUsed 为零：渲 — 的同时收掉铅笔，不让人去编辑不存在的量（同 web 门控）", async () => {
    seed.account = singlePositionAccount({ marginMode: "isolated" });
    const renderer = await renderPanel();

    expect(marginCell(renderer.container, "SOL").value).toBe("—");
    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "position-adjust-margin-SOL",
      ),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});

describe("PositionsOrdersPanel 持仓卡市场身份切市场入口（SIGLA-507）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed.account = accountWith("0.02");
    seed.marks = (coin: string) => (coin === "SOL" ? "205" : coin === "ETH" ? "3100" : undefined);
  });

  it("逐行点击各自选中本行 canonical coin，不闭包错绑到最后一行/当前行", async () => {
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "position-market-SOL").props.onPress());
    expect(selected[0]).toBe("SOL");

    await act(async () => getByTestId(renderer.container, "position-market-BTC").props.onPress());
    expect(selected[1]).toBe("BTC");

    await act(async () => getByTestId(renderer.container, "position-market-ETH").props.onPress());
    expect(selected[2]).toBe("ETH");

    expect(selected).toHaveLength(3);
    await act(async () => renderer.unmount());
  });

  it("点当前已选市场也走同一 canonical 入口（同币 no-op 归 store，卡片不加分支）", async () => {
    // 卡片对 active coin 无感知：无论 store 当前是谁，入口一律把本行 coin 交给 selectMarket。
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "position-market-SOL").props.onPress());
    await act(async () => getByTestId(renderer.container, "position-market-SOL").props.onPress());

    // 第二下等值 no-op 归 store：真切换只记一次，store 停在 SOL。
    expect(selected).toEqual(["SOL"]);
    expect(activePerpMarketStore.getState().coin).toBe("SOL");
    await act(async () => renderer.unmount());
  });

  it("每个入口有 button role、`Switch to <displayName>` a11y 名与可见 canonical 市场名", async () => {
    const renderer = await renderPanel();

    for (const coin of ["SOL", "BTC", "ETH"]) {
      const entry = getByTestId(renderer.container, `position-market-${coin}`);
      expect(entry.props.accessibilityRole).toBe("button");
      expect(entry.props.accessibilityLabel).toBe(`Switch to ${coin}-USDC`);
      // 触控范围（hitSlop）+ pressed feedback：文字本身只有 15px 行高，热区靠 hitSlop 撑开。
      expect(entry.props.hitSlop).toBe(8);
      expect(String(entry.props.className)).toContain("active:opacity-60");
      const label = entry.queryAll((element) => element.type === "Text")[0];
      expect(label?.props.children).toBe(`${coin}-USDC`);
    }
    await act(async () => renderer.unmount());
  });

  it("方向/杠杆 tag 与行内动作按钮不进导航热区（入口只圈市场名）", async () => {
    const renderer = await renderPanel();

    const entry = getByTestId(renderer.container, "position-market-SOL");
    expect(entry.queryAll((element) => element.type === "Tag")).toHaveLength(0);
    expect(entry.queryAll((element) => element.props.testID === "pos-close-SOL")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});

/** 持仓卡右上盈亏区：大号 PnL 文本 + 可选 ROE 行，连同各自落到的颜色 token。 */
function pnlCell(
  container: TestInstance,
  coin: string,
): { lines: string[]; colorClasses: string[] } {
  const cell = getByTestId(container, `position-pnl-${coin}`);
  const texts = cell.queryAll(
    (element) => element.type === "Text" && typeof element.props.children === "string",
  );
  return {
    lines: texts.map((element) => String(element.props.children)),
    colorClasses: texts.map((element) => {
      const classes = String(element.props.className ?? "").split(" ");
      return classes.find((name) => TONE_TOKENS.includes(name)) ?? "";
    }),
  };
}

describe("PositionsOrdersPanel 持仓卡 Hide balances（ADR-0137）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hideBalances.mockReturnValue(false);
    seed.account = accountWith("0.02");
    seed.marks = (coin: string) => (coin === "SOL" ? "205" : coin === "ETH" ? "3100" : undefined);
  });

  it("默认显示 PnL + ROE 与方向色", async () => {
    const renderer = await renderPanel();

    const cell = pnlCell(renderer.container, "SOL");
    expect(cell.lines).toHaveLength(3);
    expect(cell.lines[0]).toMatch(/^\+\$/);
    expect(cell.lines[1]).toMatch(/^\+.*%$/);
    expect(cell.lines[2]).toBe("ROE");
    expect(cell.colorClasses).toEqual(["text-long", "text-long", "text-text-3"]);
    await act(async () => renderer.unmount());
  });

  it("开启后 PnL/ROE 只剩掩码：无数值、无正负号、无百分比、无方向色", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const renderer = await renderPanel();

    for (const coin of ["SOL", "ETH"]) {
      const cell = pnlCell(renderer.container, coin);
      // ROE 整行消失——留着百分比等于没遮。
      expect(cell.lines).toEqual(["••••••"]);
      expect(cell.colorClasses).toEqual(["text-foreground"]);
    }
    await act(async () => renderer.unmount());
  });

  it("遮罩态与「没数据」可区分：BTC 无 mark 仍是 — 且颜色不同于掩码", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const renderer = await renderPanel();

    const masked = pnlCell(renderer.container, "SOL");
    const noData = pnlCell(renderer.container, "BTC");
    expect(masked.lines).toEqual(["••••••"]);
    expect(noData.lines).toEqual(["—"]);
    expect(noData.colorClasses).toEqual(["text-text-3"]);
    // 同色会让「藏起来了」和「还没算出来」在卡上长得一模一样。
    expect(masked.colorClasses).not.toEqual(noData.colorClasses);
    await act(async () => renderer.unmount());
  });

  // 累计资金费是已收/已付的钱，属辖域（SIGLA-1082，同 web Positions Funding）：遮值且方向色转中性；
  // 它不吃 mark，故无 mark 的 BTC 行同样遮。
  it("开启后 Funding 格只剩掩码、方向色中性化；关闭恢复带符号值与方向色", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const renderer = await renderPanel();

    for (const coin of ["SOL", "BTC"]) {
      expect(fundingCell(renderer.container, coin)).toEqual({
        text: "••••••",
        colorClass: "text-foreground",
      });
    }

    mocks.hideBalances.mockReturnValue(false);
    await rerenderPanel(renderer);

    expect(fundingCell(renderer.container, "SOL")).toEqual({
      text: "-$0.02",
      colorClass: "text-short",
    });
    expect(fundingCell(renderer.container, "BTC").text).toBe("$42.09");
    await act(async () => renderer.unmount());
  });

  it("遮罩不外溢：价格格（Entry / Mark Price）照常带值", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const renderer = await renderPanel();

    const text = collectText(renderer.container);
    expect(text).toContain("Entry Price$200");
    expect(text).toContain("Mark Price$205");
    await act(async () => renderer.unmount());
  });

  it("偏好翻回 false 后完整恢复 PnL/ROE 与方向色", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const renderer = await renderPanel();
    expect(pnlCell(renderer.container, "SOL").lines).toEqual(["••••••"]);

    mocks.hideBalances.mockReturnValue(false);
    await rerenderPanel(renderer);

    const cell = pnlCell(renderer.container, "SOL");
    expect(cell.lines).toHaveLength(3);
    expect(cell.colorClasses).toEqual(["text-long", "text-long", "text-text-3"]);
    await act(async () => renderer.unmount());
  });

  it("无 mark 的行遮罩态仍是 —（无盈亏可算 ≠ 遮罩）", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const renderer = await renderPanel();

    expect(pnlCell(renderer.container, "BTC").lines).toEqual(["—"]);
    await act(async () => renderer.unmount());
  });
});

/** 子树内的全部文本（含 Tag 内文案），用于断言入口热区里到底圈进了什么。 */
function collectText(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(collectText).join("");
}

/** 最近一次呈现给面板动作 sheet 的主体。 */
function lastOpenedSheet(): Record<string, unknown> {
  const call = mocks.presentActionSheet.mock.calls.at(-1) as unknown[] | undefined;
  expect(call).toBeDefined();
  return call?.[0] as never;
}

describe("PositionsOrdersPanel 行内杠杆标签的 Adjust Leverage 入口（SIGLA-510）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.entryGuard.mockReturnValue(true);
    seed.account = accountWith("0.02");
    seed.marks = (coin: string) => (coin === "SOL" ? "205" : coin === "ETH" ? "3100" : undefined);
  });

  it("逐行打开各自 coin 的 leverage sheet，不闭包错绑到最后一行/当前市场", async () => {
    const renderer = await renderPanel();

    for (const coin of ["SOL", "BTC", "ETH"]) {
      await act(async () =>
        getByTestId(renderer.container, `position-leverage-${coin}`).props.onPress(),
      );
      const opened = lastOpenedSheet();
      expect(opened.kind).toBe("leverage");
      expect(opened.coin).toBe(coin);
    }
    expect(mocks.presentActionSheet).toHaveBeenCalledTimes(3);
    await act(async () => renderer.unmount());
  });

  it("打开 sheet 不切 active market（下单区与顶部行情不受影响）", async () => {
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "position-leverage-BTC").props.onPress());

    expect(lastOpenedSheet().coin).toBe("BTC");
    expect(selected).toEqual([]);
    await act(async () => renderer.unmount());
  });

  it("先过统一写入口门；门不放行则既不开 sheet 也不动任何状态", async () => {
    mocks.entryGuard.mockReturnValue(false);
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "position-leverage-SOL").props.onPress());

    expect(mocks.entryGuard).toHaveBeenCalledTimes(1);
    expect(mocks.presentActionSheet).not.toHaveBeenCalled();
    expect(selected).toEqual([]);
    await act(async () => renderer.unmount());
  });

  it("每个入口有 button role、`Adjust leverage for <displayName>` a11y 名与 pressed 反馈", async () => {
    const renderer = await renderPanel();

    for (const coin of ["SOL", "BTC", "ETH"]) {
      const entry = getByTestId(renderer.container, `position-leverage-${coin}`);
      expect(entry.props.accessibilityRole).toBe("button");
      expect(entry.props.accessibilityLabel).toBe(`Adjust leverage for ${coin}-USDC`);
      expect(String(entry.props.className)).toContain("active:opacity-60");
      // 可见文案仍是徽标本身，照设计稿为 `<保证金模式> <杠杆>×`。
      expect(collectText(entry)).toBe("Cross 20×");
    }
    await act(async () => renderer.unmount());
  });

  it("触控范围左右下三面扩、向上不扩：不与正上方切市场入口的热区叠在同一条带里", async () => {
    const renderer = await renderPanel();

    const entry = getByTestId(renderer.container, "position-leverage-SOL");
    expect(entry.props.hitSlop).toEqual({ top: 0, bottom: 8, left: 8, right: 8 });
    // 切市场入口向下扩 8（SIGLA-507），故杠杆入口不得再向上扩。
    expect(getByTestId(renderer.container, "position-market-SOL").props.hitSlop).toBe(8);
    await act(async () => renderer.unmount());
  });

  it("入口只圈杠杆徽标：方向标签与 Close/Reverse/TP-SL 热区都不在它里面", async () => {
    const renderer = await renderPanel();

    const entry = getByTestId(renderer.container, "position-leverage-SOL");
    expect(collectText(entry)).not.toContain("Long");
    expect(entry.queryAll((element) => element.props.testID === "pos-close-SOL")).toHaveLength(0);
    // 反向也成立：切市场入口里没有杠杆入口。
    const marketEntry = getByTestId(renderer.container, "position-market-SOL");
    expect(
      marketEntry.queryAll((element) => element.props.testID === "position-leverage-SOL"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});

describe("PositionsOrdersPanel 持仓卡分享入口（SIGLA-508）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hideBalances.mockReturnValue(false);
    mocks.entryGuard.mockReturnValue(true);
    seed.account = accountWith("0.02");
    // BTC 无 mark：分享入口不得因此消失（卡面走共享快照的 — 降级）。
    seed.marks = (coin: string) => (coin === "SOL" ? "205" : coin === "ETH" ? "3100" : undefined);
  });

  it("每张有市场元数据的持仓卡都有独立入口（无 mark 的行也有）", async () => {
    const renderer = await renderPanel();

    for (const coin of ["SOL", "BTC", "ETH"]) {
      expect(getByTestId(renderer.container, `position-share-${coin}`)).toBeDefined();
    }
    await act(async () => renderer.unmount());
  });

  it("逐行只为**本行**构造快照：多仓位下不串行，方向/杠杆/价格逐行各归各的", async () => {
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "position-share-BTC").props.onPress());
    expect(lastOpenedSheet().kind).toBe("share");
    expect(lastOpenedSheet().snapshot).toMatchObject({
      coin: "BTC",
      displayName: "BTC-USDC",
      isLong: false,
      directionText: "SHORT 20X",
      entryPriceText: "60,000",
      // BTC 无 mark ⇒ 共享快照的降级口径，不臆造方向。
      markPriceText: "\u2014",
      roeText: "\u2014",
      tone: "unknown",
    });

    await act(async () => getByTestId(renderer.container, "position-share-SOL").props.onPress());
    expect(lastOpenedSheet().snapshot).toMatchObject({
      coin: "SOL",
      directionText: "LONG 20X",
      entryPriceText: "200.00",
      markPriceText: "205.00",
      tone: "profit",
    });
    await act(async () => renderer.unmount());
  });

  it("是读路径：不过统一写入口门（晒战绩不需要开启交易）", async () => {
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "position-share-SOL").props.onPress());

    expect(mocks.entryGuard).not.toHaveBeenCalled();
    expect(mocks.presentActionSheet).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("快照点击那一刻冻结：之后 mark 再变，已交出的卡面数值不动", async () => {
    const renderer = await renderPanel();
    await act(async () => getByTestId(renderer.container, "position-share-SOL").props.onPress());
    const opened = lastOpenedSheet().snapshot;

    seed.marks = (coin: string) => (coin === "SOL" ? "999" : undefined);
    await rerenderPanel(renderer);

    // 交出去的那份快照是纯对象：换帧不会改写它，sheet 也不会被重新呈现。
    expect(opened).toMatchObject({ markPriceText: "205.00" });
    expect(mocks.presentActionSheet).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("Hide balances 开启时入口随 PnL/ROE 一起消失，不残留在无障碍树；关闭后恢复", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const renderer = await renderPanel();

    for (const coin of ["SOL", "BTC", "ETH"]) {
      expect(
        renderer.container.queryAll((element) => element.props.testID === `position-share-${coin}`),
      ).toHaveLength(0);
    }

    mocks.hideBalances.mockReturnValue(false);
    await rerenderPanel(renderer);
    expect(getByTestId(renderer.container, "position-share-SOL")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("每个入口有 button role、带目标市场的 a11y 名与 44pt 触控目标", async () => {
    const renderer = await renderPanel();

    for (const coin of ["SOL", "BTC", "ETH"]) {
      const entry = getByTestId(renderer.container, `position-share-${coin}`);
      expect(entry.props.accessibilityRole).toBe("button");
      expect(entry.props.accessibilityLabel).toBe(`Share ${coin}-USDC position`);
      // 14pt 图标 + 上下各 15 = 44pt；左侧贴市场名不扩（避免与其 hitSlop 抢点击），右侧 30 补足 44pt。
      expect(entry.props.hitSlop).toEqual({ top: 15, bottom: 15, left: 0, right: 30 });
    }
    await act(async () => renderer.unmount());
  });
});

/** 取格内全部纯文本（label 在前、值在后）。 */
function cellTexts(container: TestInstance, testID: string): string[] {
  return getByTestId(container, testID)
    .queryAll((element) => element.type === "Text" && typeof element.props.children === "string")
    .map((element) => String(element.props.children));
}

describe("PositionsOrdersPanel 持仓卡 Size 单位切换（SIGLA-883）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hideBalances.mockReturnValue(false);
    setPositionSizeUnit("base");
    seed.account = accountWith("0.02");
    seed.marks = (coin: string) => (coin === "SOL" ? "205" : coin === "ETH" ? "3100" : undefined);
  });

  it("默认 base：label 带币种，值为币数", async () => {
    const renderer = await renderPanel();

    expect(cellTexts(renderer.container, "position-size-SOL")).toEqual([
      "Size (SOL)",
      sol.formatSizeForDisplay("10"),
    ]);
    await act(async () => renderer.unmount());
  });

  it("点任一卡的 Size 格 → 全部卡切 USDC 名义价值（|size| × mark），无 mark 的行出 —", async () => {
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "position-size-SOL").props.onPress());

    expect(cellTexts(renderer.container, "position-size-SOL")).toEqual(["Size (USDC)", "2,050.00"]);
    expect(cellTexts(renderer.container, "position-size-ETH")).toEqual(["Size (USDC)", "3,100.00"]);
    expect(cellTexts(renderer.container, "position-size-BTC")).toEqual(["Size (USDC)", "—"]);
    await act(async () => renderer.unmount());
  });

  it("USDC 模式随隐私遮罩遮住；base 模式的币数不遮", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const renderer = await renderPanel();
    expect(cellTexts(renderer.container, "position-size-SOL")[1]).toBe(
      sol.formatSizeForDisplay("10"),
    );

    await act(async () => getByTestId(renderer.container, "position-size-SOL").props.onPress());

    expect(cellTexts(renderer.container, "position-size-SOL")[1]).not.toContain("2,050");
    await act(async () => renderer.unmount());
  });
});

describe("PositionsOrdersPanel 持仓卡设计稿口径（SIGLA-883）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hideBalances.mockReturnValue(false);
    seed.marks = (coin: string) => (coin === "SOL" ? "205" : coin === "ETH" ? "3100" : undefined);
  });

  it("无 TP 也无 SL 时不渲行内 TP/SL 通栏", async () => {
    seed.account = accountWith("0.02");
    const renderer = await renderPanel();

    expect(
      renderer.container.queryAll((element) => element.props.testID === "position-tpsl-SOL"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("逐仓且有锁定保证金：保证金整格可点；全仓：纯展示格", async () => {
    seed.account = singlePositionAccount({ marginMode: "isolated", marginUsed: "7.797796" });
    const renderer = await renderPanel();
    expect(getByTestId(renderer.container, "position-margin-SOL").props.onPress).toBeTypeOf(
      "function",
    );

    seed.account = singlePositionAccount({ marginMode: "cross", marginUsed: "7.797796" });
    await rerenderPanel(renderer);
    expect(getByTestId(renderer.container, "position-margin-SOL").props.onPress).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});

describe("PositionsOrdersPanel Account 宿主（SIGLA-1064）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed.account = accountWith("0.02");
    seed.marks = () => "205";
    // 交易页停在 BTC：Account 宿主也不得据此出「Hide other markets」。
    seed.activeMarket = btc;
    mocks.openOrderRows = [];
  });

  function lineTabs(container: TestInstance): TestInstance {
    const [tabs] = container.queryAll((element) => element.type === "LineTabs");
    if (tabs === undefined) throw new Error("Missing LineTabs");
    return tabs;
  }

  function transMessages(container: TestInstance): string[] {
    return container
      .queryAll((element) => element.type === "Trans")
      .map((element) => String(element.props.message ?? element.props.id));
  }

  async function renderAccountPanel(onSelectMarket = vi.fn()) {
    const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
    await act(async () =>
      renderer.render(
        withSpot(
          <PositionsOrdersPanel
            address={ADDRESS}
            embed="account"
            onSelectMarket={onSelectMarket}
          />,
        ),
      ),
    );
    await settle();
    return renderer;
  }

  it("只点按切换的两面 Positions (n) / Open Orders (n)，不横滑、无 Strategy", async () => {
    const renderer = await renderAccountPanel();

    expect(renderer.container.queryAll((element) => element.type === "SwipeTabs")).toHaveLength(0);
    const tabs = lineTabs(renderer.container);
    expect(tabs.props.options).toEqual([
      { value: "positions", label: "Positions (3)" },
      { value: "orders", label: "Open Orders (0)" },
    ]);
    expect(tabs.props.value).toBe("positions");
    expect(getByTestId(renderer.container, "position-market-SOL")).toBeDefined();

    await act(async () => lineTabs(renderer.container).props.onChange("orders"));
    expect(lineTabs(renderer.container).props.value).toBe("orders");
    expect(
      renderer.container.queryAll((element) => element.type === "OpenOrdersSection"),
    ).toHaveLength(1);
    expect(
      renderer.container.queryAll((e) => e.props.testID === "position-market-SOL"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("没有交易市场语境：不出「Hide other markets」，也不出 History 入口", async () => {
    const renderer = await renderAccountPanel();

    for (const testID of ["positions-only-active-market", "positions-history"]) {
      expect(renderer.container.queryAll((e) => e.props.testID === testID)).toHaveLength(0);
    }
    await act(async () => lineTabs(renderer.container).props.onChange("orders"));
    const [section] = renderer.container.queryAll(
      (element) => element.type === "OpenOrdersSection",
    );
    expect(section?.props.leadingSlot).toBeNull();
    await act(async () => renderer.unmount());
  });

  it("持仓与永续挂单的市场名去向由宿主给（选市场 + 跳交易页），不直接调 selectMarket", async () => {
    const onSelectMarket = vi.fn();
    const renderer = await renderAccountPanel(onSelectMarket);

    await act(async () => getByTestId(renderer.container, "position-market-BTC").props.onPress());
    expect(onSelectMarket).toHaveBeenCalledWith("BTC");
    expect(selected).toEqual([]);

    await act(async () => lineTabs(renderer.container).props.onChange("orders"));
    const [section] = renderer.container.queryAll(
      (element) => element.type === "OpenOrdersSection",
    );
    expect(section?.props.onSelectPerpMarket).toBe(onSelectMarket);
    await act(async () => renderer.unmount());
  });

  it("持仓动作照常可用：平仓先过统一写入口门再拉 sheet", async () => {
    const renderer = await renderAccountPanel();

    await act(async () => getByTestId(renderer.container, "pos-close-SOL").props.onPress());
    expect(mocks.entryGuard).toHaveBeenCalledTimes(1);
    expect(mocks.presentActionSheet).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("无持仓：空态「No open positions」（稿 `Empty` 样式）", async () => {
    seed.account = new AccountSummary({
      address: ADDRESS,
      accountValue: "0",
      totalMarginUsed: "0",
      withdrawable: "0",
      positions: [],
    });
    const renderer = await renderAccountPanel();

    expect(lineTabs(renderer.container).props.options[0]).toEqual({
      value: "positions",
      label: "Positions (0)",
    });
    const [empty] = renderer.container.queryAll((element) => element.type === "EmptyState");
    expect(empty?.props.text).toBe("No open positions");
    await act(async () => renderer.unmount());
  });

  it("Trade 宿主不回退：仍是横滑三面 + History 入口 + 「Hide other markets」，市场名走 selectMarket", async () => {
    const renderer = await renderPanel();

    expect(renderer.container.queryAll((element) => element.type === "LineTabs")).toHaveLength(0);
    for (const value of ["positions", "orders", "strategy"]) {
      expect(getByTestId(renderer.container, `panel-tab-${value}`)).toBeDefined();
    }
    expect(getByTestId(renderer.container, "positions-history")).toBeDefined();
    expect(getByTestId(renderer.container, "positions-only-active-market")).toBeDefined();
    await act(async () => getByTestId(renderer.container, "position-market-SOL").props.onPress());
    expect(selected).toContain("SOL");
    await act(async () => renderer.unmount());
  });
});

describe("PositionsOrdersPanel Account 宿主挂单只列永续（SIGLA-1064）", () => {
  const perpRow = { type: "perps", market: btc, order: { oid: 1, coin: "BTC" } };
  const spotRow = { type: "spot", market: { coin: "@107" }, order: { oid: 2 } };

  beforeEach(() => {
    vi.clearAllMocks();
    seed.account = accountWith("0.02");
    seed.marks = () => "205";
    seed.activeMarket = undefined;
    mocks.openOrderRows = [perpRow, spotRow];
  });

  async function openOrdersFace(embed: "trade" | "account") {
    const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
    await act(async () =>
      renderer.render(withSpot(<PositionsOrdersPanel address={ADDRESS} embed={embed} />)),
    );
    await settle();
    if (embed === "account") {
      const [tabs] = renderer.container.queryAll((element) => element.type === "LineTabs");
      await act(async () => tabs?.props.onChange("orders"));
    } else {
      await act(async () => getByTestId(renderer.container, "panel-tab-orders").props.onPress());
    }
    const [section] = renderer.container.queryAll(
      (element) => element.type === "OpenOrdersSection",
    );
    if (section === undefined) throw new Error("Missing OpenOrdersSection");
    return { renderer, section };
  }

  it("Account：计数与列表只含永续行，Cancel all 撤单范围同口径（不撤看不到的 spot）", async () => {
    const { renderer, section } = await openOrdersFace("account");

    const [tabs] = renderer.container.queryAll((element) => element.type === "LineTabs");
    expect(tabs?.props.options[1]).toEqual({ value: "orders", label: "Open Orders (1)" });
    expect(section.props.read.projection.visibleRows).toEqual([perpRow]);

    const bulk = section.props.bulkAction as { props: { onPress: () => void } };
    await act(async () => bulk.props.onPress());
    expect(lastOpenedSheet()).toEqual({
      kind: "cancelAllOrders",
      onlyCoin: undefined,
      onlyPerps: true,
    });
    await act(async () => renderer.unmount());
  });

  it("Trade 不回退：跨 Perps / Spot 全列，Cancel all 不收窄到永续", async () => {
    const { renderer, section } = await openOrdersFace("trade");

    expect(section.props.read.projection.visibleRows).toEqual([perpRow, spotRow]);
    const bulk = section.props.bulkAction as { props: { onPress: () => void } };
    await act(async () => bulk.props.onPress());
    expect(lastOpenedSheet()).toMatchObject({ kind: "cancelAllOrders", onlyPerps: false });
    await act(async () => renderer.unmount());
  });
});

describe("PositionsOrdersPanel 动作 sheet 归面板自持（SIGLA-1913）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.entryGuard.mockReturnValue(true);
    seed.account = accountWith("0.02");
    seed.marks = () => "205";
    seed.activeMarket = undefined;
    mocks.openOrderRows = [];
  });

  it("面板就地声明一只动作 sheet，交出的是自己的 controller", async () => {
    const renderer = await renderPanel();

    const sheets = renderer.container.queryAll((element) => element.type === "PositionActionSheet");
    expect(sheets).toHaveLength(1);
    expect(sheets[0]?.props.sheet.present).toBe(mocks.presentActionSheet);
    await act(async () => renderer.unmount());
  });

  it("写动作先过统一写入口门，放行后按行呈现各自主体（平仓 / TP-SL / 反手 / 全部平仓）", async () => {
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "pos-close-BTC").props.onPress());
    expect(lastOpenedSheet()).toEqual({ kind: "close", coin: "BTC" });

    const tpslButtons = renderer.container.queryAll(
      (element) => element.type === "Pressable" && collectText(element) === "TP/SL",
    );
    await act(async () => tpslButtons.at(-1)?.props.onPress());
    expect(lastOpenedSheet()).toEqual({ kind: "tpsl", coin: "ETH" });

    const [reverse] = renderer.container.queryAll(
      (element) => element.type === "Pressable" && collectText(element) === "Reverse",
    );
    await act(async () => reverse?.props.onPress());
    expect(lastOpenedSheet()).toEqual({ kind: "reverse", coin: "SOL" });

    const [closeAll] = renderer.container.queryAll(
      (element) => element.type === "Pressable" && collectText(element) === "Close All",
    );
    await act(async () => closeAll?.props.onPress());
    const subject = lastOpenedSheet() as { kind: string; coins: ReadonlySet<string> };
    expect(subject.kind).toBe("closeAll");
    expect([...subject.coins].sort()).toEqual(["BTC", "ETH", "SOL"]);

    expect(mocks.entryGuard).toHaveBeenCalledTimes(4);
    expect(mocks.presentActionSheet).toHaveBeenCalledTimes(4);
    await act(async () => renderer.unmount());
  });

  it("门不放行 ⇒ 不呈现任何 sheet", async () => {
    mocks.entryGuard.mockReturnValue(false);
    const renderer = await renderPanel();

    await act(async () => getByTestId(renderer.container, "pos-close-SOL").props.onPress());
    const [tpsl] = renderer.container.queryAll(
      (element) => element.type === "Pressable" && collectText(element) === "TP/SL",
    );
    await act(async () => tpsl?.props.onPress());

    expect(mocks.entryGuard).toHaveBeenCalledTimes(2);
    expect(mocks.presentActionSheet).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("账户地址一变即收起在场 sheet：旧账户的动作不跟到新账户", async () => {
    const renderer = await renderPanel();
    const before = mocks.cancelActionSheet.mock.calls.length;

    await act(async () =>
      renderer.render(
        withSpot(<PositionsOrdersPanel address={"0x00000000000000000000000000000000000000ff"} />),
      ),
    );

    expect(mocks.cancelActionSheet.mock.calls.length).toBeGreaterThan(before);
    await act(async () => renderer.unmount());
  });
});
