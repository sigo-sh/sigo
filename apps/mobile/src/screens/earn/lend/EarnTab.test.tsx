import { act, createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type TradingGateKind } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { lendingRuntimeSlot, type EarnActionOperation } from "@sigla/lending";
import {
  createTestLendingRuntime,
  EarnAction,
  EarnInterestRecord,
  LendingAccountState,
  LendingReserve,
} from "@sigla/lending/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket } from "@sigla/spot/testing";
import { setHideBalances } from "@sigla/trade-settings";

import { platformRuntime } from "../../../boot/platformRuntime";
import { nativeSheetFake } from "../../../ui/testing";
import { EarnTab } from "./EarnTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  address: "0x00000000000000000000000000000000000000aa" as string | undefined,
  /** 真 `useAccountMode` 经 `TestAccountProvider` 读 HL `userAbstraction` 替身：回本场景的模式。 */
  mode: "default" as "default" | "portfolioMargin",
  /** Trading Write Intent 门（真 `useLendingWriteEntryAction` 经它折叠）：放行与否看 `guard`。 */
  gate: "Ready" as TradingGateKind,
  guard: vi.fn(() => true),
  openTradeTarget: vi.fn(),
  openURL: vi.fn(),
  refetchReserves: vi.fn(),
  refetchAccount: vi.fn(),
  refetchInterest: vi.fn(),
  refetchActions: vi.fn(),
  refetchSpot: vi.fn(),
  shareCsvFile: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
  Linking: { openURL: mocks.openURL },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string; id?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return {
    Trans: ({ children }: { children?: unknown }) => children,
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }),
  };
});
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
/** HYPE/USDC 现货：资产名跳转经真 hook 在 markets 里求规范定位串；USDC 自身无 BASE/USDC 市场 ⇒ 不可点。 */
const HYPE_USDC = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: true,
});
/** fake spot runtime 的 token 元数据；CSV 导出断言复用同一份，避免与实际喂给组件的值走岔。 */
const SPOT_TOKENS: SpotTokenMetadata[] = [
  {
    index: 0,
    name: "USDC",
    displayName: "USDC",
    tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
    szDecimals: 8,
    weiDecimals: 8,
    evmContract: null,
    isHyperEvmNative: false,
  },
  {
    index: 150,
    name: "HYPE",
    displayName: "HYPE",
    tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
    szDecimals: 2,
    weiDecimals: 8,
    evmContract: null,
    isHyperEvmNative: true,
  },
];

// 写动作 body 各有组件测试（含失效守卫）；这里只断言入口路由（呈现了哪个 body、带什么主体）。
vi.mock("./EarnActionSheet", () => ({
  EarnActionSheet: "EarnActionSheet",
  useEarnActionSheetGuard: () => undefined,
}));
vi.mock("../../../platform/auth/AuthGate", () => ({ useAuthedAddress: () => mocks.address }));
vi.mock("../../../platform/navigation/screenDemandContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../platform/navigation/TabBarSpacer", () => ({ TabBarSpacer: "TabBarSpacer" }));
vi.mock("../../../platform/market-picker/tradeTarget", () => ({
  useTradeTargetSelection: () => ({ open: mocks.openTradeTarget, select: vi.fn() }),
}));
// 原生边界（写文件 + 系统分享）替身：屏测断言「交给平台层的内容 / 文件名」，落盘契约归 shareCsvFile.test。
vi.mock("../../../platform/csv-export/shareCsvFile", () => ({ shareCsvFile: mocks.shareCsvFile }));
vi.mock("../../../platform/feedback/feedback", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  notify: mocks.notify,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary", foreground: "foreground", text3: "text3" }),
}));
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentSpotAssetLogoIdentity: (tokenId: string) => tokenId,
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../ui/foundation/toneClass")>(
    "../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../ui/trading/signed-text/SignedText")>(
    "../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
  ...(await vi.importActual("../../../ui/primitives/sort-header/SortHeader")),
  ...(await vi.importActual("../../../ui/trading/stat/Stat")),
  ...(await vi.importActual("../../../ui/patterns/degraded-notice/DegradedNotice")),
  // 假 LoadMoreButton：剩余 > 0 才出，文案带剩余条数（真件走 Button + Trans，这里只守外部行为）。
  LoadMoreButton: ({
    remaining,
    onPress,
    testID,
  }: {
    remaining: number;
    onPress: () => void;
    testID?: string;
  }) =>
    remaining > 0
      ? createElement(
          "Pressable",
          { testID, onPress },
          createElement("Text", null, `Load more · ${remaining} remaining`),
        )
      : null,
  Button: ({ children, ...rest }: { children?: ReactNode }) =>
    createElement("Button", rest, children),
  Card: ({ children, ...rest }: { children?: ReactNode }) => createElement("Card", rest, children),
  Coin: "Coin",
  Chip: ({
    children,
    onPress,
    testID,
    accessibilityLabel,
  }: {
    children: ReactNode;
    onPress: () => void;
    testID?: string;
    accessibilityLabel?: string;
  }) =>
    createElement(
      "Pressable",
      { testID, onPress, accessibilityLabel },
      createElement("Text", null, children),
    ),
  Row: ({
    label,
    value,
    ...rest
  }: {
    label: ReactNode;
    value: ReactNode;
    testID?: string;
    onLabelPress?: () => void;
    infoHint?: string;
  }) => createElement("Row", rest, label, ":", value),
  LineTabs: "LineTabs",
  ChoiceSheet: "ChoiceSheet",
  InfoSheet: "InfoSheet",
  // 本 tab 自持的 sheet（Asset / 写动作 / 排序 / 说明）走真 Sheet + 原生替身（`nativeSheetFake` autoSettle）。
  ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
  // 假 FlashList：全量渲染（同官方「测试环境挂全部 item」前提），空数据时出 ListEmptyComponent。
  FlashList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
    ...rest
  }: {
    data: ReadonlyArray<unknown>;
    renderItem: (info: { item: unknown; index: number }) => ReactNode;
    ListHeaderComponent: ReactNode;
    ListEmptyComponent: ReactNode;
    ListFooterComponent: ReactNode;
    testID?: string;
    onEndReached?: () => void;
  }) =>
    createElement(
      "FlashList",
      rest,
      ListHeaderComponent,
      data.length === 0
        ? ListEmptyComponent
        : data.map((item, index) =>
            createElement(Fragment, { key: index }, renderItem({ item, index })),
          ),
      ListFooterComponent,
    ),
}));

const USDC = 0;
const HYPE = 150;

function reserves(): LendingReserve[] {
  return [
    new LendingReserve({
      token: HYPE,
      supplyYearlyRate: "0.1",
      borrowYearlyRate: "0",
      oraclePx: "40",
      ltv: "0.65",
      totalSupplied: "1000",
      totalBorrowed: "0",
    }),
    new LendingReserve({
      token: USDC,
      supplyYearlyRate: "0.05",
      borrowYearlyRate: "0.08",
      oraclePx: "1",
      ltv: "0",
      totalSupplied: "5000",
      totalBorrowed: "2000",
    }),
  ];
}

function account(): LendingAccountState {
  return new LendingAccountState([
    { token: HYPE, supplyBasis: "1", supplyValue: "1", borrowBasis: "0", borrowValue: "0" },
    { token: USDC, supplyBasis: "100", supplyValue: "100", borrowBasis: "0", borrowValue: "0" },
  ]);
}

function query<T>(
  data: T | undefined,
  state: Partial<{ isLoading: boolean; isError: boolean }>,
  refetch: () => void,
) {
  return { data, isLoading: false, isError: false, refetch, ...state };
}

/**
 * 一份读态 → 假 Lending runtime 的读口：loading = 永不落地、error = 拒绝、否则回数据。
 * 首读之后的每次回读（Retry）记一次 `refetch`，断言「重取了哪份」。
 */
function source<T>(spec: ReturnType<typeof query<T>>): () => Promise<T> {
  let reads = 0;
  return () => {
    reads += 1;
    if (reads > 1) spec.refetch();
    if (spec.isLoading) return new Promise<T>(() => undefined);
    if (spec.isError) return Promise.reject(new Error("read failed"));
    return Promise.resolve(spec.data as T);
  };
}

interface Scenario {
  readonly address?: string | undefined;
  readonly mode?: "default" | "portfolioMargin";
  readonly reserves?: ReturnType<typeof query<ReadonlyArray<LendingReserve>>>;
  readonly account?: ReturnType<typeof query<LendingAccountState>>;
  readonly interest?: ReturnType<typeof query<ReadonlyArray<EarnInterestRecord>>>;
  readonly actions?: ReturnType<typeof query<ReadonlyArray<EarnAction>>>;
}

/** 真 Lending 读 hook 经假 runtime 读（不再替换 hook）；每次 render 一份新 QueryClient，互不串缓存。 */
function setup(scenario: Scenario = {}) {
  mocks.address =
    "address" in scenario ? scenario.address : "0x00000000000000000000000000000000000000aa";
  // 未登录时真 hook 拿不到地址、查询不开（同旧替身的 data undefined）。
  mocks.mode = scenario.mode ?? "default";
  return createTestLendingRuntime({
    reserves: source(scenario.reserves ?? query(reserves(), {}, mocks.refetchReserves)),
    accountState: source(scenario.account ?? query(account(), {}, mocks.refetchAccount)),
    interest: source(scenario.interest ?? query([], {}, mocks.refetchInterest)),
    earnActions: source(scenario.actions ?? query([], {}, mocks.refetchActions)),
  });
}

async function render(scenario?: Scenario): Promise<Root> {
  const lending = setup(scenario);
  // spot 读态走真 hook + fake runtime：无 Spot 余额 ⇒ 行内 Supply 按 noSpotAvailable 置灰（官方只置灰不解释）。
  const spot = createTestSpotRuntime({ markets: [HYPE_USDC], tokens: SPOT_TOKENS, balances: [] });
  const readSpotMetadata = spot.info.getSpotMetadataDto;
  spot.info.getSpotMetadataDto = () => {
    mocks.refetchSpot();
    return readSpotMetadata();
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text", "Button", "Row"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(lendingRuntimeSlot, lending),
            bindRuntime(platformRuntimeSlot, platformRuntime),
            bindRuntime(spotRuntimeSlot, spot),
          ]}
        >
          <TestAccountProvider
            platform={platformRuntime}
            accountMode={{ info: { userAbstraction: () => Promise.resolve(mocks.mode) } }}
          >
            <TradingWriteIntentAdapterProvider
              gateKind={mocks.gate}
              guard={mocks.guard}
              requestEnableTrading={() => undefined}
              connect={() => undefined}
            >
              <EarnTab />
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // React Query 的读回与通知（setTimeout 批量派发）落地。
  for (let i = 0; i < 3; i += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  }
  // spot 账户 feed 经 rAF 合帧落进展示 store（~16ms）。
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 40)));
  return renderer;
}

function textContent(element: TestInstance): string {
  return element.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  const match = matches[0];
  if (matches.length !== 1 || match === undefined) {
    throw new Error(`Expected one testID ${testID}, received ${String(matches.length)}`);
  }
  return match;
}

/** 只读查询面：整棵树，或某只在场 sheet 的视图（同一棵树）。 */
interface View {
  readonly container: TestInstance;
}

function queryTestId(renderer: View, testID: string): TestInstance[] {
  return renderer.container.queryAll((element) => element.props.testID === testID);
}

function text(renderer: View, testID: string): string {
  return textContent(getByTestId(renderer.container, testID));
}

function isDisabled(element: TestInstance): boolean {
  const props = element.props as {
    disabled?: boolean;
    accessibilityState?: { disabled?: boolean };
  };
  return props.disabled === true || props.accessibilityState?.disabled === true;
}

async function press(element: TestInstance) {
  await act(async () => (element.props as { onPress: () => void }).onPress());
}

async function switchView(renderer: Root, view: "supplyBorrow" | "interest" | "history") {
  const tabs = getByTestId(renderer.container, "earn-view");
  await act(async () => (tabs.props as { onChange: (value: string) => void }).onChange(view));
}

/** 树里唯一一个某类替身 body（InfoSheet / ChoiceSheet / EarnActionSheet）；不在场即抛。 */
function body(renderer: Root, type: string): TestInstance {
  const [node, ...rest] = renderer.container.queryAll((element) => element.type === type);
  if (node === undefined || rest.length > 0) throw new Error(`Expected one ${type} body`);
  return node;
}

function sheetMounted(testID: string): boolean {
  return nativeSheetFake.sheet(testID).mounted;
}

/** 关闭完成后接续的动作（签名门 / 呈现下一张 / 导航）要多走几拍 microtask（原生替身 autoSettle）。 */
async function settle() {
  await act(async () => {
    for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
  });
}

function supplyRowOrder(renderer: Root): string[] {
  return renderer.container
    .queryAll(
      (element) =>
        element.type === "Pressable" && /^earn-supply-\d+$/.test(String(element.props.testID)),
    )
    .map((element) => String(element.props.testID));
}

/**
 * 点行 ⇒ 呈现 tab 自持的 Asset sheet（body 就在 tab 的子树里）。返回该 sheet 的视图：`unmount` = 用户下拉关掉它
 * （按取消结算，不触发任何出口）。
 */
async function openAsset(
  renderer: Root,
  side: "supply" | "borrow",
  token: number,
): Promise<View & { readonly unmount: () => Promise<void> }> {
  await press(getByTestId(renderer.container, `earn-${side}-${String(token)}`));
  expect(sheetMounted("earn-asset-native-sheet")).toBe(true);
  return {
    container: getByTestId(renderer.container, `earn-${side}-asset-sheet`),
    unmount: async () => {
      if (sheetMounted("earn-asset-native-sheet")) {
        nativeSheetFake.sheet("earn-asset-native-sheet").userDismiss();
      }
      await Promise.resolve();
    },
  };
}

function earnAction(time: number, operation: EarnActionOperation, amount: string): EarnAction {
  return new EarnAction({
    time,
    hash: `0xhash${String(time)}`,
    token: "USDC",
    operation,
    amount,
    interestAmount: "0",
  });
}

describe("Explore › Earn 只读（SIGLA-1047）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.gate = "Ready";
    mocks.guard.mockReturnValue(true);
    setHideBalances(false);
  });

  it("Hide balances 开：汇总卡 Your Total Supplied/Borrowed 与卡片行 Your Supplied/Borrowed 打码；Total Supplied（全市场）不遮", async () => {
    setHideBalances(true);
    const renderer = await render();

    expect(text(renderer, "earn-summary-total-supplied")).toBe("••••••");
    expect(text(renderer, "earn-summary-total-borrowed-value")).toBe("••••••");
    // 行：我的数量与 USD 副行都打码。
    expect(text(renderer, "earn-supply-150-mine")).toBe("••••••");
    expect(text(renderer, "earn-supply-150-usd")).toBe("••••••");
    // sheet：Your Supplied / 利息打码；Total Supplied 不遮。
    const sheet = await openAsset(renderer, "supply", 150);
    expect(text(sheet, "earn-supply-150-yourSupplied")).toContain("••••••");
    expect(text(sheet, "earn-supply-150-totalSupplied")).not.toContain("••••••");
    await act(async () => sheet.unmount());
    const borrowSheet = await openAsset(renderer, "borrow", 0);
    expect(text(borrowSheet, "earn-borrow-0-yourInterestOwed")).toContain("••••••");
    await act(async () => borrowSheet.unmount());
    await act(async () => renderer.unmount());

    setHideBalances(false);
    const shown = await render();
    expect(text(shown, "earn-summary-total-supplied")).toBe("$140.00");
    await act(async () => shown.unmount());
  });

  it("汇总三卡取 calculateLendingSummary；Supply / Borrow 紧凑行出摘要 + 行级 USD", async () => {
    const renderer = await render();

    expect(text(renderer, "earn-summary-total-supplied")).toBe("$140.00");
    expect(text(renderer, "earn-summary-total-borrowed-value")).toBe("$0.00");
    // Supply 行：副行 = LTV / Not collateral；我的数量 + USD（数量 × oracle 价）。
    expect(text(renderer, "earn-supply-150-subline")).toBe("LTV 65.00%");
    expect(text(renderer, "earn-supply-150-apy")).toBe("10.00%");
    expect(text(renderer, "earn-supply-150-mine")).toBe("1.00");
    expect(text(renderer, "earn-supply-150-usd")).toBe("$40.00");
    expect(text(renderer, "earn-supply-0-subline")).toBe("Not collateral");
    expect(text(renderer, "earn-supply-0-mine")).toBe("100.00");
    expect(text(renderer, "earn-supply-0-usd")).toBe("$100.00");
    // Borrow 行：副行 = oracle 价；无借款 ⇒ 数量位 `—`、无 USD。
    expect(text(renderer, "earn-borrow-0-subline")).toBe("$1.00");
    expect(text(renderer, "earn-borrow-0-mine")).toBe("—");
    expect(queryTestId(renderer, "earn-borrow-0-usd")).toHaveLength(0);
    // 行内不再出字段行 / 动作按钮（都在 Asset sheet）。
    expect(queryTestId(renderer, "earn-supply-150-ltv")).toHaveLength(0);
    expect(queryTestId(renderer, "supply-action-150")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("Borrow 行有借款：数量 + USD 副行（数量 × oracle 价）", async () => {
    const renderer = await render({
      account: query(
        new LendingAccountState([
          { token: HYPE, supplyBasis: "10", supplyValue: "10", borrowBasis: "0", borrowValue: "0" },
          {
            token: USDC,
            supplyBasis: "0",
            supplyValue: "0",
            borrowBasis: "25",
            borrowValue: "25.5",
          },
        ]),
        {},
        mocks.refetchAccount,
      ),
    });

    expect(text(renderer, "earn-borrow-0-mine")).toBe("25.50");
    expect(text(renderer, "earn-borrow-0-usd")).toBe("$25.50");
    await act(async () => renderer.unmount());
  });

  it("点行开 Asset sheet：字段与原大卡逐项一致（按 web 列集）", async () => {
    const renderer = await render();

    const supply = await openAsset(renderer, "supply", 150);
    expect(text(supply, "earn-supply-150-ltv")).toContain("65.00%");
    expect(text(supply, "earn-supply-150-apy")).toContain("10.00%");
    expect(text(supply, "earn-supply-150-oraclePrice")).toContain("$40.00");
    expect(queryTestId(supply, "earn-supply-150-liquidationPrice")).toHaveLength(1);
    expect(text(supply, "earn-supply-150-yourSupplied")).toContain("1.00 HYPE");
    expect(queryTestId(supply, "earn-supply-150-yourInterestEarned")).toHaveLength(1);
    expect(queryTestId(supply, "earn-supply-150-totalSupplied")).toHaveLength(1);
    // 资产列是标题、动作列是底栏按钮，不出字段行。
    expect(queryTestId(supply, "earn-supply-150-asset")).toHaveLength(0);
    await act(async () => supply.unmount());

    const borrow = await openAsset(renderer, "borrow", 0);
    for (const key of [
      "ltv",
      "apy",
      "oraclePrice",
      "yourBorrowed",
      "yourInterestOwed",
      "totalBorrowed",
    ]) {
      expect(queryTestId(borrow, `earn-borrow-0-${key}`)).toHaveLength(1);
    }
    expect(queryTestId(borrow, "borrow-action-0")).toHaveLength(1);
    expect(queryTestId(borrow, "repay-action-0")).toHaveLength(1);
    await act(async () => borrow.unmount());
    await act(async () => renderer.unmount());
  });

  it("Portfolio Margin 隐藏两张表的利息列，页头 Supply 置灰并可点开原因", async () => {
    const renderer = await render({ mode: "portfolioMargin" });

    const supplySheet = await openAsset(renderer, "supply", 0);
    expect(queryTestId(supplySheet, "earn-supply-0-yourInterestEarned")).toHaveLength(0);
    expect(queryTestId(supplySheet, "earn-supply-0-ltv")).toHaveLength(1);
    await act(async () => supplySheet.unmount());
    const borrowSheet = await openAsset(renderer, "borrow", 0);
    expect(queryTestId(borrowSheet, "earn-borrow-0-yourInterestOwed")).toHaveLength(0);
    await act(async () => borrowSheet.unmount());
    const supply = getByTestId(renderer.container, "earn-global-supply");
    expect(isDisabled(supply)).toBe(true);
    await press(supply);
    expect(body(renderer, "InfoSheet").props.description).toContain(
      "Manual supplying and withdrawing is disabled.",
    );
    await act(async () => renderer.unmount());
  });

  it("N/A 有说明：Quote 的 LTV、Collateral 的利息在 sheet 内联展示说明", async () => {
    const renderer = await render();

    const quote = await openAsset(renderer, "supply", 0);
    expect(text(quote, "earn-supply-0-ltv")).toContain("N/A");
    expect(text(quote, "earn-supply-0-ltv-hint")).toBe("This asset is only borrowable");
    await act(async () => quote.unmount());
    const collateral = await openAsset(renderer, "supply", 150);
    expect(text(collateral, "earn-supply-150-yourInterestEarned")).toContain("N/A");
    expect(text(collateral, "earn-supply-150-yourInterestEarned-hint")).toBe(
      "This asset does not earn interest",
    );
    await act(async () => collateral.unmount());
    await act(async () => renderer.unmount());
  });

  it("列头点击改变排序：换列从升序起，同列再点翻转方向（同 web 列头）", async () => {
    const renderer = await render();
    expect(supplyRowOrder(renderer)).toEqual(["earn-supply-150", "earn-supply-0"]);

    await press(getByTestId(renderer.container, "earn-supply-head-apy"));
    expect(supplyRowOrder(renderer)).toEqual(["earn-supply-0", "earn-supply-150"]);
    await press(getByTestId(renderer.container, "earn-supply-head-apy"));
    expect(supplyRowOrder(renderer)).toEqual(["earn-supply-150", "earn-supply-0"]);

    // Your Supplied：HYPE 1 枚 < USDC 100 枚，升序 HYPE 在前。
    await press(getByTestId(renderer.container, "earn-supply-head-mine"));
    expect(supplyRowOrder(renderer)).toEqual(["earn-supply-150", "earn-supply-0"]);
    await press(getByTestId(renderer.container, "earn-supply-head-mine"));
    expect(supplyRowOrder(renderer)).toEqual(["earn-supply-0", "earn-supply-150"]);
    await act(async () => renderer.unmount());
  });

  it("Sort by 下拉保留全部排序键（8 个），选中即按「换列从升序起」排", async () => {
    const renderer = await render();

    await press(getByTestId(renderer.container, "earn-supply-sort-trigger"));
    const sheet = body(renderer, "ChoiceSheet");
    const values = (sheet.props.options as { value: string }[]).map((option) => option.value);
    expect(values).toEqual([
      "asset",
      "ltv",
      "apy",
      "oraclePrice",
      "liquidationPrice",
      "yourSupplied",
      "yourInterestEarned",
      "totalSupplied",
    ]);
    await act(async () => (sheet.props.onSelect as (value: string) => void)("apy"));
    expect(sheetMounted("earn-sort-native-sheet")).toBe(false);
    expect(supplyRowOrder(renderer)).toEqual(["earn-supply-0", "earn-supply-150"]);
    await act(async () => renderer.unmount());
  });

  it("sheet 标题：有 BASE/USDC 现货市场才可点，点进对应现货交易页", async () => {
    const renderer = await render();

    const hype = await openAsset(renderer, "supply", 150);
    await press(getByTestId(hype.container, "earn-supply-asset-150"));
    await settle();
    // 先收起 Asset sheet，原生关闭完成后才导航。
    expect(sheetMounted("earn-asset-native-sheet")).toBe(false);
    expect(mocks.openTradeTarget).toHaveBeenCalledWith(
      { kind: "spot", locator: "HYPE/USDC" },
      expect.objectContaining({ openTrade: expect.any(Function) }),
    );
    await act(async () => hype.unmount());
    const usdc = await openAsset(renderer, "supply", 0);
    expect(getByTestId(usdc.container, "earn-supply-asset-0").type).toBe("Text");
    await act(async () => usdc.unmount());
    await act(async () => renderer.unmount());
  });

  it("可用动作过签名门；不可用且无说明的只置灰", async () => {
    const renderer = await render();
    const sheet = await openAsset(renderer, "supply", 150);

    const withdraw = getByTestId(sheet.container, "withdraw-action-150");
    expect(isDisabled(withdraw)).toBe(false);
    // 无 Spot 余额 ⇒ noSpotAvailable，官方只置灰不解释。
    const supply = getByTestId(sheet.container, "supply-action-150");
    expect(supply.type).toBe("Button");
    expect(isDisabled(supply)).toBe(true);
    await press(withdraw);
    await settle();
    expect(sheetMounted("earn-asset-native-sheet")).toBe(false);
    expect(mocks.guard).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("写动作入口：签名门放行才开 sheet，会话带发起地址与 token；门挡下不开", async () => {
    const renderer = await render();
    const sheet = await openAsset(renderer, "supply", 150);
    expect(sheetMounted("earn-action-native-sheet")).toBe(false);

    await press(getByTestId(sheet.container, "withdraw-action-150"));
    await settle();
    // 互不相关的两张依次呈现：Asset 已离场、过了签名门，写动作 sheet 在场。
    expect(sheetMounted("earn-asset-native-sheet")).toBe(false);
    expect(sheetMounted("earn-action-native-sheet")).toBe(true);
    expect(body(renderer, "EarnActionSheet").props.initial).toEqual({
      kind: "withdraw",
      token: 150,
      address: "0x00000000000000000000000000000000000000aa",
    });

    // 门没开（访客 → 登录 / 未 Enable Trading）：门自己拉起对应 sheet，这里不再开写动作 sheet。
    mocks.guard.mockReturnValue(false);
    // 提交成功由 body 交出 `done`：写动作 sheet 收起，不导航。
    await act(async () =>
      (body(renderer, "EarnActionSheet").props.onExit as (exit: unknown) => void)({
        kind: "done",
      }),
    );
    expect(sheetMounted("earn-action-native-sheet")).toBe(false);
    expect(mocks.openTradeTarget).not.toHaveBeenCalled();

    await press(getByTestId(renderer.container, "earn-global-withdraw"));
    await settle();
    expect(mocks.guard).toHaveBeenCalledTimes(2);
    expect(sheetMounted("earn-action-native-sheet")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("写动作 sheet 交出「去现货手动换」：先收起，原生关闭完成后进该现货交易页", async () => {
    const renderer = await render();
    await press(getByTestId(renderer.container, "earn-global-supply"));
    await settle();
    const action = body(renderer, "EarnActionSheet");

    await act(async () =>
      (action.props.onExit as (exit: unknown) => void)({
        kind: "openMarket",
        locator: "HYPE/USDC",
      }),
    );
    await settle();
    expect(sheetMounted("earn-action-native-sheet")).toBe(false);
    expect(mocks.openTradeTarget).toHaveBeenCalledWith(
      { kind: "spot", locator: "HYPE/USDC" },
      expect.objectContaining({ openTrade: expect.any(Function) }),
    );
    await act(async () => renderer.unmount());
  });

  it("页头 Supply 默认 USDC、Borrow 默认首个 Quote Reserve", async () => {
    const renderer = await render();

    await press(getByTestId(renderer.container, "earn-global-supply"));
    await settle();
    expect(body(renderer, "EarnActionSheet").props.initial).toMatchObject({
      kind: "supply",
      token: 0,
    });
    await act(async () => renderer.unmount());
  });

  it("网络关闭手动借款：Borrow 置灰，点开说明原因", async () => {
    const spy = vi.spyOn(platformRuntime.network, "isManualBorrowEnabled").mockReturnValue(false);
    const renderer = await render();

    const borrow = getByTestId(renderer.container, "earn-global-borrow");
    expect(isDisabled(borrow)).toBe(true);
    await press(borrow);
    expect(mocks.guard).not.toHaveBeenCalled();
    expect(body(renderer, "InfoSheet").props.description).toBe(
      "Borrowing is not available on this network yet.",
    );
    spy.mockRestore();
    await act(async () => renderer.unmount());
  });

  it("访客：汇总 --；写入口全部可点，只过签名门（门拉起登录 sheet），不开写动作 sheet", async () => {
    // 访客门是 NotReady：run 被门挡下（门自己拉起登录 sheet）。
    mocks.gate = "NotReady";
    mocks.guard.mockReturnValue(false);
    const renderer = await render({ address: undefined });

    expect(text(renderer, "earn-summary-total-supplied")).toBe("--");
    expect(text(renderer, "earn-summary-health-factor-value")).toBe("--");
    for (const action of ["supply", "withdraw", "borrow", "repay"]) {
      const entry = getByTestId(renderer.container, `earn-global-${action}`);
      expect(isDisabled(entry)).toBe(false);
      await press(entry);
    }
    // 行点开 Asset sheet（只读面照常）；sheet 内动作同样可点、只过签名门。
    const sheet = await openAsset(renderer, "supply", 150);
    await press(getByTestId(sheet.container, "withdraw-action-150"));
    await settle();
    expect(mocks.guard).toHaveBeenCalledTimes(5);
    expect(sheetMounted("earn-action-native-sheet")).toBe(false);
    // reserves 是公共读：访客照样看得到两张表。
    expect(supplyRowOrder(renderer)).toHaveLength(2);
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });

  it("reserves 三态：loading / error+Retry / empty", async () => {
    let renderer = await render({
      reserves: query(undefined, { isLoading: true }, mocks.refetchReserves),
    });
    expect(queryTestId(renderer, "earn-reserves-loading")).toHaveLength(1);
    await act(async () => renderer.unmount());

    renderer = await render({
      reserves: query(undefined, { isError: true }, mocks.refetchReserves),
    });
    // spot 元数据首拉已发生；Retry 必须再读一次。
    mocks.refetchSpot.mockClear();
    await press(getByTestId(renderer.container, "earn-reserves-error-retry"));
    expect(mocks.refetchReserves).toHaveBeenCalled();
    expect(mocks.refetchSpot).toHaveBeenCalled();
    await act(async () => renderer.unmount());

    renderer = await render({ reserves: query([], {}, mocks.refetchReserves) });
    expect(queryTestId(renderer, "earn-reserves-empty")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("账户态失败：表格照常，顶部提示 + Retry 只重取账户", async () => {
    const renderer = await render({
      account: query(undefined, { isError: true }, mocks.refetchAccount),
    });

    expect(supplyRowOrder(renderer)).toHaveLength(2);
    await press(getByTestId(renderer.container, "earn-account-error-retry"));
    expect(mocks.refetchAccount).toHaveBeenCalledTimes(1);
    expect(mocks.refetchReserves).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("Interest：三态 + Load more 每次多露 25 行", async () => {
    let renderer = await render({
      interest: query(undefined, { isLoading: true }, mocks.refetchInterest),
    });
    await switchView(renderer, "interest");
    expect(queryTestId(renderer, "earn-interest-loading")).toHaveLength(1);
    await act(async () => renderer.unmount());

    renderer = await render({
      interest: query(undefined, { isError: true }, mocks.refetchInterest),
    });
    await switchView(renderer, "interest");
    await press(getByTestId(renderer.container, "earn-interest-error-retry"));
    expect(mocks.refetchInterest).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());

    renderer = await render();
    await switchView(renderer, "interest");
    expect(queryTestId(renderer, "earn-interest-empty")).toHaveLength(1);
    await act(async () => renderer.unmount());

    const records = Array.from(
      { length: 30 },
      (_, index) =>
        new EarnInterestRecord({ time: 1_000 + index, token: "USDC", borrow: "0", supply: "0.5" }),
    );
    renderer = await render({ interest: query(records, {}, mocks.refetchInterest) });
    await switchView(renderer, "interest");
    const rows = () =>
      renderer.container.queryAll((element) =>
        String(element.props.testID).startsWith("earn-interest-row-"),
      );
    expect(rows()).toHaveLength(25);
    expect(text(renderer, "earn-interest-paid-1000-USDC")).toBe("--");
    expect(text(renderer, "earn-interest-earned-1000-USDC")).toBe("0.50000000");
    expect(text(renderer, "earn-load-more")).toBe("Load more · 5 remaining");
    await press(getByTestId(renderer.container, "earn-load-more"));
    expect(rows()).toHaveLength(30);
    expect(queryTestId(renderer, "earn-load-more")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("Earn Action History：三态 + 来源去向 + explorer 链接", async () => {
    let renderer = await render({
      actions: query(undefined, { isError: true }, mocks.refetchActions),
    });
    await switchView(renderer, "history");
    await press(getByTestId(renderer.container, "earn-history-error-retry"));
    expect(mocks.refetchActions).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());

    renderer = await render();
    await switchView(renderer, "history");
    expect(queryTestId(renderer, "earn-history-empty")).toHaveLength(1);
    await act(async () => renderer.unmount());

    const action = earnAction(2_000, "supply", "10");
    renderer = await render({ actions: query([action], {}, mocks.refetchActions) });
    await switchView(renderer, "history");
    const row = getByTestId(renderer.container, `earn-action-row-${action.id}`);
    expect(textContent(row)).toContain("Spot → Earn");
    expect(text(renderer, `earn-action-change-${action.id}`)).toBe("-10 USDC");
    await press(getByTestId(renderer.container, `earn-action-explorer-${action.id}`));
    expect(mocks.openURL).toHaveBeenCalledWith(
      platformRuntime.network.getExplorerTxUrl(action.hash),
    );
    await act(async () => renderer.unmount());
  });
});

describe("Explore › Earn CSV 导出（SIGLA-1057）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.shareCsvFile.mockResolvedValue({ kind: "shared" });
  });

  it("Interest：内容 = 包根 buildEarnInterestCsv（同 web 原始记录），文件名同 web；无数据置灰", async () => {
    let renderer = await render();
    await switchView(renderer, "interest");
    expect(isDisabled(getByTestId(renderer.container, "earn-interest-export"))).toBe(true);
    await act(async () => renderer.unmount());

    const records = [
      new EarnInterestRecord({ time: 1_000, token: "USDC", borrow: "0.25", supply: "0.5" }),
      new EarnInterestRecord({ time: 2_000, token: "HYPE", borrow: "0", supply: "1.5" }),
    ];
    renderer = await render({ interest: query(records, {}, mocks.refetchInterest) });
    await switchView(renderer, "interest");
    const button = getByTestId(renderer.container, "earn-interest-export");
    expect(isDisabled(button)).toBe(false);
    await press(button);

    // 内容 = 原始记录按时间升序（paid 输出原始 borrow），token 列走显示名；文件名同 web。
    expect(mocks.shareCsvFile).toHaveBeenCalledOnce();
    const [content, fileName] = mocks.shareCsvFile.mock.calls[0] as [string, string];
    expect(fileName).toBe("borrow_lend_interest.csv");
    const lines = content.split("\n");
    expect(lines[0]).toBe("time,token,paid,earned");
    expect(lines[1]).toMatch(/,USDC,0\.25,0\.5$/);
    expect(lines[2]).toMatch(/,HYPE,0,1\.5$/);
    expect(mocks.notify).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("Action History：内容 = 包根 buildEarnActionHistoryCsv（全量行，不随滚动分段截断）；无数据置灰", async () => {
    let renderer = await render();
    await switchView(renderer, "history");
    expect(isDisabled(getByTestId(renderer.container, "earn-history-export"))).toBe(true);
    await act(async () => renderer.unmount());

    const actions = Array.from({ length: 30 }, (_, index) =>
      earnAction(3_000 + index, index % 2 === 0 ? "supply" : "withdraw", "10"),
    );
    renderer = await render({ actions: query(actions, {}, mocks.refetchActions) });
    await switchView(renderer, "history");
    await press(getByTestId(renderer.container, "earn-history-export"));

    expect(mocks.shareCsvFile).toHaveBeenCalledOnce();
    const [content, fileName] = mocks.shareCsvFile.mock.calls[0] as [string, string];
    expect(fileName).toBe("earn_action_history.csv");
    // 时间升序、原始位置值（分离余额账户的现货侧 = spot）、fee 恒 0 USDC。
    expect(content.split("\n")[1]).toMatch(/,supply,spot,earn,-10 USDC,0 USDC$/);
    // 表头 + 30 行：屏上只露 25 行，导出仍是全量。
    expect(content.split("\n")).toHaveLength(31);
    await act(async () => renderer.unmount());
  });

  it("平台层失败映一条 error toast；用户关掉面板（shared）不出反馈", async () => {
    mocks.shareCsvFile.mockResolvedValue({ kind: "shareFailed" });
    const records = [
      new EarnInterestRecord({ time: 1_000, token: "USDC", borrow: "0", supply: "0.5" }),
    ];
    const renderer = await render({ interest: query(records, {}, mocks.refetchInterest) });
    await switchView(renderer, "interest");
    await press(getByTestId(renderer.container, "earn-interest-export"));

    expect(mocks.notify).toHaveBeenCalledExactlyOnceWith(
      "The CSV file couldn't be shared. Please try again.",
      "error",
    );
    await act(async () => renderer.unmount());
  });
});
