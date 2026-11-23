import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot, type OutcomeBrowseMarket, type OutcomeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime, projectOutcomeCard } from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { claimPendingOutcomeDirection } from "../../platform/market-picker/outcomeTradeIntent";
import { OutcomeDetailScreen } from "./OutcomeDetailScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// 行情 feed 的展示层按 rAF 合帧（node 环境没有 rAF）：用 setTimeout 驱动，settle 里一并落地。
vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) =>
  setTimeout(() => callback(performance.now()), 0),
);
vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) =>
  clearTimeout(handle),
);

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  push: vi.fn(),
  openTradeTarget: vi.fn(),
  selectTradeTarget: vi.fn(),
  askBot: vi.fn(),
  share: vi.fn(),
  /** 概率历史的 wire 出口（`candleSnapshot`）：按测试摆空 / 失败 / 挂起。 */
  candleSnapshot: vi.fn(
    async (_params: {
      coin: string;
      interval: string;
      startTime: number;
    }): Promise<unknown[]> => [],
  ),
  sheetPresent: vi.fn(),
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
vi.mock("react-native-svg", () => ({
  default: "Svg",
  Circle: "Circle",
  Line: "Line",
  Path: "Path",
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mocks.navigate, push: mocks.push }),
}));
vi.mock("@lingui/react", () => ({
  Trans: ({
    message,
    id,
    values,
  }: {
    message?: string;
    id: string;
    values?: Record<string, unknown>;
  }) => (message ?? id).replace(/\{(\w+)\}/g, (_m, key: string) => String(values?.[key] ?? "")),
  useLingui: () => ({
    i18n: {
      locale: "en-US",
      _: (
        descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
      ) =>
        typeof descriptor === "string"
          ? descriptor
          : (descriptor.message ?? descriptor.id).replace(/\{(\w+)\}/g, (_m, key: string) =>
              String(descriptor.values?.[key] ?? ""),
            ),
    },
    _: (descriptor: string | { id: string; message?: string; values?: Record<string, unknown> }) =>
      typeof descriptor === "string"
        ? descriptor
        : (descriptor.message ?? descriptor.id).replace(/\{(\w+)\}/g, (_m, key: string) =>
            String(descriptor.values?.[key] ?? ""),
          ),
  }),
}));
vi.mock("../../platform/api/siglaOrigins", () => ({
  siglaWebOrigin: () => "https://testnet.sigla.pro",
}));
vi.mock("../../platform/auth/AuthGate", () => ({
  useAuthedAddress: () => "0x3b58a1d9000000000000000000000000000000a1",
}));
vi.mock("../../platform/market-search/useAskBot", () => ({
  useAskBot: () => mocks.askBot,
}));
vi.mock("../../platform/market-picker/tradeTarget", () => ({
  useTradeTargetSelection: () => ({
    open: mocks.openTradeTarget,
    select: mocks.selectTradeTarget,
  }),
}));
vi.mock("../messages/group/MarketGroupCard", () => ({ MarketGroupCard: () => null }));
vi.mock("../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../platform/sharing/useLinkSharing", () => ({
  useLinkSharing: () => ({ pending: false, copy: vi.fn(), share: mocks.share }),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    primary: "#0f0",
    hair: "#222",
    text3: "#888",
    foreground: "#fff",
    mutedForeground: "#aaa",
    fill2: "#222",
    outcomeYes: "#0f0",
    outcomeNo: "#f00",
    onFill: "#fff",
  }),
}));
vi.mock("./market-data/Hip4DeployerDisclaimer", () => ({
  Hip4DeployerDisclaimer: () => null,
}));
vi.mock("./outcome/browse/OutcomeBrowseIcon", () => ({
  OutcomeBrowseIcon: () => null,
}));
vi.mock("../../ui", async () => {
  const { createElement } = await import("react");
  return {
    Screen: "Screen",
    sheetBodyListMaxHeight: (height: number) => height * 0.7,
    // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
    ...(await vi.importActual<typeof import("../../ui/foundation/toneClass")>(
      "../../ui/foundation/toneClass",
    )),
    ...(await vi.importActual<typeof import("../../ui/trading/signed-text/SignedText")>(
      "../../ui/trading/signed-text/SignedText",
    )),
    ...(await vi.importActual("../../ui/patterns/bottom-action-bar/BottomActionBar")),
    ...(await vi.importActual("../../ui/primitives/row/Row")),
    ...(await vi.importActual("../../ui/foundation/radius")),
    ...(await vi.importActual("../../ui/foundation/fixedColors")),
    ...(await vi.importActual("../../ui/primitives/tag/Tag")),
    ...(await vi.importActual("../../ui/patterns/state-panel/StatePanel")),
    Skeleton: () => null,
    Button: ({ children, ...props }: { children: ReactNode }) =>
      createElement("Button", props, createElement("Text", null, children)),
    Card: ({ children, ...props }: { children: ReactNode }) =>
      createElement("View", props, children),
    Header: ({
      titleView,
      rightIcons,
    }: {
      titleView?: ReactNode;
      rightIcons?: ReadonlyArray<{ accessibilityLabel: string; onPress: () => void }>;
    }) =>
      createElement(
        "View",
        null,
        titleView,
        ...(rightIcons ?? []).map((item, index) =>
          createElement("IconButton", {
            key: `header-right-${String(index)}`,
            accessibilityLabel: item.accessibilityLabel,
            onPress: item.onPress,
          }),
        ),
      ),
    Segmented: (props: Record<string, unknown>) => createElement("Segmented", props),
    Sheet: ({ children }: { children: ReactNode }) => createElement("View", null, children),
    SheetHeader: () => null,
    SheetScrollView: ({ children }: { children: ReactNode }) =>
      createElement("View", null, children),
    useSheet: () => ({
      present: mocks.sheetPresent,
      confirm: vi.fn(),
      cancel: vi.fn(),
    }),
  };
});

function slot(outcomeId: number, name: string, over: Partial<OutcomeSlot> = {}): OutcomeSlot {
  const yes = outcomeId * 10;
  return {
    outcomeId,
    name,
    yesCoin: `#${yes}`,
    yesChance: new BigNumber("0.6"),
    noChance: new BigNumber("0.4"),
    volume24h: new BigNumber("1000"),
    noVolume24h: new BigNumber("500"),
    quoteToken: "USDC",
    sides: [
      { binarySide: 0, side: "yes", token: yes, label: "Yes" },
      { binarySide: 1, side: "no", token: yes + 1, label: "No" },
    ],
    sideSlugs: [`${name}-yes`, `${name}-no`],
    ...over,
  };
}

function question(slots: ReadonlyArray<OutcomeSlot>, over: Partial<OutcomeBrowseMarket> = {}) {
  return {
    identity: { kind: "question", questionId: 1 },
    questionId: 1,
    fallbackOutcomeId: 99,
    name: "Who wins?",
    category: "sports",
    subCategory: undefined,
    icon: undefined,
    searchKeywords: [],
    settlementDetails: { kind: "unavailable", title: "Who wins?" },
    openInterest: new BigNumber("2500"),
    firstYesCoin: "#100",
    slots,
    ...over,
  } as OutcomeBrowseMarket;
}

function standalone(
  over: Partial<OutcomeSlot> = {},
  marketOver: Partial<OutcomeBrowseMarket> = {},
) {
  return {
    identity: { kind: "standalone", outcomeId: 5 },
    outcomeId: 5,
    name: "BTC above 80k?",
    category: "crypto",
    subCategory: undefined,
    icon: undefined,
    searchKeywords: [],
    settlementDetails: { kind: "unavailable", title: "BTC above 80k?" },
    openInterest: new BigNumber("100"),
    firstYesCoin: "#50",
    slots: [slot(5, "btc", over)],
    ...marketOver,
  } as OutcomeBrowseMarket;
}

function byTestId(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

function one(container: TestInstance, testID: string): TestInstance {
  const matches = byTestId(container, testID);
  expect(matches, testID).toHaveLength(1);
  return matches[0]!;
}

/** 子树里全部文本，按出现顺序以空格拼接。 */
function text(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children
    .map((child) => text(child))
    .filter((part) => part !== "")
    .join(" ");
}

/** 本人持仓的 wire（余额 + 估值 mark）；缺省无持仓。 */
const account: {
  balances: ReadonlyArray<{ coin: string; total: string; hold: string; entryNtl: string }>;
  marks: Readonly<Record<string, string>>;
} = { balances: [], marks: {} };

/** 持仓投影要的在架 universe：standalone #5「BTC above 80k?」（与夹具市场同身份）。 */
const OUTCOME_META = {
  outcomes: [
    {
      outcome: 5,
      name: "BTC above 80k?",
      description: "",
      sideSpecs: [{ name: "Yes" }, { name: "No" }],
    },
  ],
  questions: [],
};

/** 让 React Query 的通知批（setTimeout 0）与 WS 合帧落地。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let subscriptions = new FakeSubscriptionClient();

async function renderScreen(
  market: OutcomeBrowseMarket,
  initial: { outcomeId: number; side: "yes" | "no" },
) {
  const card = projectOutcomeCard(market);
  if (card === null) throw new Error("fixture should project a card");
  subscriptions = new FakeSubscriptionClient();
  const runtime = createTestOutcomeRuntime({
    subscriptions,
    info: {
      outcomeMeta: () => Promise.resolve(OUTCOME_META),
      spotClearinghouseState: () => Promise.resolve({ balances: account.balances }),
      candleSnapshot: mocks.candleSnapshot,
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider create={() => [bindRuntime(outcomeRuntimeSlot, runtime)]}>
          <OutcomeDetailScreen market={market} card={card} initial={initial} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 订阅异步建立：先让 meta / WS 订阅落地再推帧。
  await settle();
  const coins = Object.keys(account.marks);
  await act(async () => {
    subscriptions.push(
      "spotAssetCtxs",
      undefined,
      coins.map((coin) => ({
        coin,
        markPx: account.marks[coin],
        dayNtlVlm: "0",
        circulatingSupply: "0",
      })),
    );
    subscriptions.push("allMids", undefined, { mids: { "#50": "0.5", ...account.marks } });
  });
  await settle();
  return { renderer };
}

/** 行情头订阅的结果 coin（SDK 侧 channel = `activeSpotAssetCtx:<coin>`），按打开顺序。 */
function statsCoins(): string[] {
  return subscriptions.opened
    .filter((key) => key.startsWith("activeSpotAssetCtx:"))
    .map((key) => key.slice("activeSpotAssetCtx:".length));
}

/** 最近一批概率历史请求：窗口 interval + 各线 coin。 */
function lastHistoryBatch(): { readonly interval: string; readonly coins: string[] } {
  const calls = mocks.candleSnapshot.mock.calls.map(([params]) => params);
  const interval = calls.at(-1)?.interval ?? "";
  const startTime = calls.at(-1)?.startTime;
  return {
    interval,
    coins: calls
      .filter((call) => call.interval === interval && call.startTime === startTime)
      .map((call) => call.coin),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.candleSnapshot.mockImplementation(async () => []);
  account.balances = [];
  account.marks = {};
  claimPendingOutcomeDirection("btc-yes");
  claimPendingOutcomeDirection("btc-no");
});

describe("OutcomeDetailScreen —— 买入导航（SIGLA-2168 全屏下单页）", () => {
  it("Buy Yes：带该结果的 Yes slug 与买入方向，push /outcome-trade", async () => {
    const { renderer } = await renderScreen(standalone(), { outcomeId: 5, side: "yes" });

    expect(text(one(renderer.container, "outcome-detail-buy-yes"))).toContain("Yes");
    await act(async () => one(renderer.container, "outcome-detail-buy-yes").props.onPress());

    expect(mocks.openTradeTarget).toHaveBeenCalledWith(
      { kind: "outcome", locator: "btc-yes" },
      expect.objectContaining({ openTrade: expect.any(Function) }),
    );
    mocks.openTradeTarget.mock.calls[0]?.[1].openTrade();
    expect(mocks.push).toHaveBeenCalledWith("/outcome-trade");
    expect(claimPendingOutcomeDirection("btc-yes")).toBe("buy");
    await act(async () => renderer.unmount());
  });

  it("Buy No：No 侧 slug，方向仍是买入", async () => {
    const { renderer } = await renderScreen(standalone(), { outcomeId: 5, side: "no" });

    await act(async () => one(renderer.container, "outcome-detail-buy-no").props.onPress());
    expect(mocks.openTradeTarget).toHaveBeenCalledWith(
      { kind: "outcome", locator: "btc-no" },
      expect.anything(),
    );
    expect(claimPendingOutcomeDirection("btc-no")).toBe("buy");
    await act(async () => renderer.unmount());
  });

  it("该结果缺 No 侧已验证的 metadata / slug → 只禁用 No 侧买入键", async () => {
    const { renderer } = await renderScreen(
      standalone({
        sides: [{ binarySide: 0, side: "yes", token: 50, label: "Yes" }],
        sideSlugs: ["btc-yes", undefined] as unknown as readonly [string, string],
      }),
      { outcomeId: 5, side: "yes" },
    );

    expect(one(renderer.container, "outcome-detail-buy-yes").props.disabled).toBe(false);
    expect(one(renderer.container, "outcome-detail-buy-no").props.disabled).toBe(true);
    await act(async () => renderer.unmount());
  });
});

describe("OutcomeDetailScreen —— 顶栏（Market | Ask Bot / 分享 / Pro）", () => {
  it("Ask Bot 把本市场标题带进聊天草稿", async () => {
    const { renderer } = await renderScreen(standalone(), { outcomeId: 5, side: "yes" });

    const tabs = one(renderer.container, "outcome-detail-tabs");
    await act(async () => tabs.props.onChange("askBot"));
    expect(mocks.askBot).toHaveBeenCalledWith(expect.stringContaining("BTC above 80k?"));
    await act(async () => renderer.unmount());
  });

  it("分享发出当前结果的 web 详情链接", async () => {
    const { renderer } = await renderScreen(standalone(), { outcomeId: 5, side: "yes" });

    const share = renderer.container.queryAll(
      (element) => element.props.accessibilityLabel === "Share",
    )[0];
    await act(async () => share?.props.onPress());
    expect(mocks.share).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("Pro 键把当前结果 / 侧设成活跃 outcome 市场，再 push /outcome-pro", async () => {
    const { renderer } = await renderScreen(standalone(), { outcomeId: 5, side: "yes" });

    const pro = renderer.container.queryAll(
      (element) => element.props.accessibilityLabel === "Pro trading view",
    )[0];
    await act(async () => pro?.props.onPress());
    expect(mocks.openTradeTarget).toHaveBeenCalledWith(
      { kind: "outcome", locator: "btc-yes" },
      expect.objectContaining({ openTrade: expect.any(Function) }),
    );
    mocks.openTradeTarget.mock.calls.at(-1)?.[1].openTrade();
    expect(mocks.push).toHaveBeenCalledWith("/outcome-pro");
    await act(async () => renderer.unmount());
  });
});

describe("OutcomeDetailScreen —— 结果选择同步", () => {
  it("多结果问题：全部结果进列表；切换后大数字 / 图数据 / 底部价格与倍数一起换", async () => {
    const market = question([
      slot(10, "Increase", { yesChance: new BigNumber("0.77"), noChance: new BigNumber("0.24") }),
      slot(11, "No change", { yesChance: new BigNumber("0.21"), noChance: new BigNumber("0.8") }),
      slot(12, "Decrease", { yesChance: new BigNumber("0.03"), noChance: new BigNumber("0.97") }),
    ]);
    const { renderer } = await renderScreen(market, { outcomeId: 10, side: "yes" });

    expect(byTestId(renderer.container, "outcome-detail-outcome-#100")).toHaveLength(1);
    expect(byTestId(renderer.container, "outcome-detail-outcome-#110")).toHaveLength(1);
    expect(byTestId(renderer.container, "outcome-detail-outcome-#120")).toHaveLength(1);
    expect(lastHistoryBatch().coins).toEqual(["#100", "#110", "#120"]);
    expect(statsCoins().at(-1)).toBe("#100");
    expect(text(one(renderer.container, "outcome-detail-chance"))).toBe("77%");
    expect(one(renderer.container, "outcome-detail-buy-yes").props.sub).toBe("1.30x");

    await act(async () => one(renderer.container, "outcome-detail-outcome-#110").props.onPress());
    await settle();
    expect(statsCoins().at(-1)).toBe("#110");
    expect(text(one(renderer.container, "outcome-detail-chance"))).toBe("21%");
    expect(text(one(renderer.container, "outcome-detail-selected"))).toBe("No change");
    expect(one(renderer.container, "outcome-detail-buy-yes").props.sub).toBe("4.76x");
    expect(text(one(renderer.container, "outcome-detail-buy-no"))).toContain("80");
    expect(one(renderer.container, "outcome-detail-buy-no").props.sub).toBe("1.25x");

    await act(async () => one(renderer.container, "outcome-detail-outcome-#120").props.onPress());
    expect(text(one(renderer.container, "outcome-detail-chance"))).toBe("3%");
    await act(async () => renderer.unmount());
  });

  it("standalone：Yes / No 两行，定位串的侧作为初始选择；次行印对侧价", async () => {
    const { renderer } = await renderScreen(standalone(), { outcomeId: 5, side: "no" });

    expect(byTestId(renderer.container, "outcome-detail-outcome-#50")).toHaveLength(1);
    expect(byTestId(renderer.container, "outcome-detail-outcome-#51")).toHaveLength(1);
    expect(text(one(renderer.container, "outcome-detail-selected"))).toBe("No");
    expect(text(one(renderer.container, "outcome-detail-chance"))).toBe("40%");
    // 次行印对侧价：No 行看到 Yes 60¢，Yes 行看到 No 40¢。
    expect(text(one(renderer.container, "outcome-detail-outcome-#51"))).toContain("Yes 60¢");
    await act(async () => renderer.unmount());
  });

  it("具名两侧（非 Yes/No）：列表与底部按钮都用协议侧名", async () => {
    const named = standalone({
      sides: [
        { binarySide: 0, side: "yes", token: 50, label: "ATL" },
        { binarySide: 1, side: "no", token: 51, label: "MIA" },
      ],
    });
    const { renderer } = await renderScreen(named, { outcomeId: 5, side: "yes" });

    expect(text(one(renderer.container, "outcome-detail-buy-yes"))).toContain("ATL");
    expect(text(one(renderer.container, "outcome-detail-buy-no"))).toContain("MIA");
    expect(text(one(renderer.container, "outcome-detail-selected"))).toBe("ATL");
    await act(async () => renderer.unmount());
  });
});

describe("OutcomeDetailScreen —— 真实缺失态 / 详情区块", () => {
  it("概率为 0 与缺失不同：0% vs —", async () => {
    const zero = await renderScreen(standalone({ yesChance: new BigNumber(0) }), {
      outcomeId: 5,
      side: "yes",
    });
    expect(text(one(zero.renderer.container, "outcome-detail-chance"))).toBe("0%");
    await act(async () => zero.renderer.unmount());

    const missing = await renderScreen(standalone({ yesChance: undefined }), {
      outcomeId: 5,
      side: "yes",
    });
    expect(text(one(missing.renderer.container, "outcome-detail-chance"))).toBe("—");
    await act(async () => missing.renderer.unmount());
  });

  it("成交量 chip 用全部结果两侧合计：side 0 无量也不显示 $0（SIGLA-2176）", async () => {
    const { renderer } = await renderScreen(
      standalone({ volume24h: new BigNumber(0), noVolume24h: new BigNumber("5000") }),
      { outcomeId: 5, side: "yes" },
    );

    const volume = text(one(renderer.container, "outcome-detail-volume"));
    expect(volume).toContain("$5.0K Vol");
    expect(volume).not.toContain("$0 Vol");
    await act(async () => renderer.unmount());
  });

  it("无到期依据 / 无规则：不猜时间不编规则；Full rules 入口隐藏", async () => {
    const { renderer } = await renderScreen(standalone(), { outcomeId: 5, side: "yes" });

    expect(text(one(renderer.container, "outcome-detail-subtitle"))).toBe("Crypto");
    expect(byTestId(renderer.container, "outcome-detail-rules-unavailable")).toHaveLength(1);
    expect(byTestId(renderer.container, "outcome-detail-full-rules")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("有 recurring 结算时刻 → 副标题印 Settles 日期；有规则时 Full rules 打开 sheet", async () => {
    const market = standalone(
      {},
      {
        settlesAt: Date.UTC(2026, 9, 22, 11, 0),
        venue: "acme",
        settlementDetails: {
          kind: "available",
          title: "BTC above 80k?",
          summary: "Resolves to $1 if BTC is above 80k at expiry.",
          rules: [{ label: "Yes", description: "BTC above 80k settles to $1." }],
          sideLabels: ["Yes", "No"],
          conclusion: undefined,
        },
      },
    );
    const { renderer } = await renderScreen(market, { outcomeId: 5, side: "yes" });

    expect(text(one(renderer.container, "outcome-detail-subtitle"))).toMatch(/Settles\s+Oct/);
    expect(text(one(renderer.container, "outcome-detail-subtitle"))).toContain("acme");
    await act(async () => one(renderer.container, "outcome-detail-full-rules").props.onPress());
    expect(mocks.sheetPresent).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("有持仓 → Your position 印份额 / 均价 / 估值 / 获胜派付", async () => {
    const market = standalone();
    // 12 份 Yes，入场名义 8.52（均价 0.71），mark 0.77 → 估值 9.24；真 hook 从余额 + 估值投影出持仓行。
    account.balances = [{ coin: "+50", total: "12", hold: "0", entryNtl: "8.52" }];
    account.marks = { "#50": "0.77", "#51": "0.23" };
    const { renderer } = await renderScreen(market, { outcomeId: 5, side: "yes" });

    const card = one(renderer.container, "outcome-detail-positions");
    expect(text(card)).toContain("12");
    expect(text(card)).toContain("71.0¢");
    expect(text(card)).toContain("$9.24");
    expect(text(card)).toContain("If BTC above 80k? wins");
    expect(text(card)).toContain("$12.00");
    await act(async () => renderer.unmount());
  });

  it("概率历史：空 → No price history yet；失败 → 报错 + Retry；加载中 → 骨架", async () => {
    // 空：candle 快照零根。
    mocks.candleSnapshot.mockImplementation(async () => []);
    const empty = await renderScreen(standalone(), { outcomeId: 5, side: "yes" });
    expect(byTestId(empty.renderer.container, "outcome-detail-chart-empty")).toHaveLength(1);
    expect(byTestId(empty.renderer.container, "outcome-detail-chart")).toHaveLength(0);
    await act(async () => empty.renderer.unmount());

    // 失败：快照请求被拒（非瞬时错误，不内部重试）；Retry = 重新请求。
    mocks.candleSnapshot.mockImplementation(async () => {
      throw new Error("candleSnapshot rejected");
    });
    const failed = await renderScreen(standalone(), { outcomeId: 5, side: "yes" });
    expect(byTestId(failed.renderer.container, "outcome-detail-chart-error")).toHaveLength(1);
    const before = mocks.candleSnapshot.mock.calls.length;
    const retry = byTestId(failed.renderer.container, "outcome-detail-chart-error-retry")[0];
    await act(async () => retry?.props.onPress());
    await settle();
    expect(mocks.candleSnapshot.mock.calls.length).toBeGreaterThan(before);
    await act(async () => failed.renderer.unmount());

    // 加载中：快照请求挂起。
    mocks.candleSnapshot.mockImplementation(() => new Promise<never>(() => undefined));
    const loading = await renderScreen(standalone(), { outcomeId: 5, side: "yes" });
    expect(byTestId(loading.renderer.container, "outcome-detail-chart-loading")).toHaveLength(1);
    await act(async () => loading.renderer.unmount());
  });

  it("时间窗切换换 candle 窗口；默认 1W", async () => {
    const { renderer } = await renderScreen(standalone(), { outcomeId: 5, side: "yes" });

    // 1W 窗口 = 1h candle；1h 窗口 = 1m candle（窗口 → interval 归内核）。
    expect(lastHistoryBatch().interval).toBe("1h");
    await act(async () => one(renderer.container, "outcome-detail-window").props.onChange("1h"));
    await settle();
    expect(lastHistoryBatch().interval).toBe("1m");
    await act(async () => renderer.unmount());
  });
});
