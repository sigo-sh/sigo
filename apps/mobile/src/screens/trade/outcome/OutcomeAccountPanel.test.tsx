import { act, createElement, useEffect, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider, type AccountContextValue } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import {
  outcomeRuntimeSlot,
  type ActiveOutcomeMarket,
  type OutcomeBrowseMarket,
} from "@sigla/outcome";
import { selectOutcomeCoin } from "@sigla/outcome/shell";
import { createTestOutcomeRuntime, OutcomeMarket } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  type TestPerpsRuntime,
  type TestPerpsRuntimeOptions,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime, FakeSubscriptionClient } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { claimPendingOutcomeDirection } from "../../../platform/market-picker/outcomeTradeIntent";
import { OutcomeAccountPanel } from "./OutcomeAccountPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  navigate: vi.fn(),
  openTradeTarget: vi.fn(),
  /** 交易签名者替身：只摆 `exchange.cancel`（撤单 wire 出口）；`pending` 时永不返回。 */
  exchangeCancel: vi.fn(async (_action: unknown): Promise<unknown> => ({ status: "ok" })),
  cancelOrder: vi.fn(async (_action: { run: () => Promise<unknown> }) => true),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: mocks.push, navigate: mocks.navigate }),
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
  useLingui: () => {
    const translate = (
      descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
    ) =>
      typeof descriptor === "string"
        ? descriptor
        : (descriptor.message ?? descriptor.id).replace(/\{(\w+)\}/g, (_m, key: string) =>
            String(descriptor.values?.[key] ?? ""),
          );
    return { i18n: { locale: "en-US", _: translate }, _: translate };
  },
}));
// 撤单动作走真 `useCancelOutcomeOrderActions`：门由真 Ready 会话 + 真写意图门给，只把签名者换成替身。
// 挂单读走真 `useAccountActivity`：perps / spot / outcome 三份 fake runtime 摆 wire（见 `renderPanel`）。
vi.mock("../useMobileCancelFeedback", () => ({
  useMobileCancelFeedback: () => ({ cancelOrder: mocks.cancelOrder }),
}));
vi.mock("../../../platform/market-picker/tradeTarget", () => ({
  useTradeTargetSelection: () => ({ open: mocks.openTradeTarget, select: vi.fn() }),
}));
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#0f0" }),
}));
vi.mock("../TradePanelRail", () => ({
  PanelRail: ({ children }: { children: ReactNode }) => createElement("View", null, children),
  PanelHistoryLink: () => null,
}));
vi.mock("../../../ui", async () => ({
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../ui/foundation/toneClass")>(
    "../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../ui/trading/signed-text/SignedText")>(
    "../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
  ...(await vi.importActual("../../../ui/trading/stat/Stat")),
  ...(await vi.importActual("../../../ui/patterns/degraded-notice/DegradedNotice")),
  Spinner: "Spinner",
  ...(await vi.importActual("../../../ui/primitives/grid-cell/GridCell")),
  ...(await vi.importActual("../../../ui/primitives/card-button/CardButton")),
  Button: ({ children, ...props }: { children: ReactNode }) =>
    createElement("Button", props, createElement("Text", null, children)),
  Checkbox: "Checkbox",
  LineTabs: ({
    options,
    onChange,
  }: {
    options: ReadonlyArray<{ value: string; label: string }>;
    onChange: (value: string) => void;
  }) =>
    createElement(
      "View",
      null,
      ...options.map((option) =>
        createElement(
          "Pressable",
          {
            key: option.value,
            testID: `${option.value}-tab`,
            onPress: () => onChange(option.value),
          },
          createElement("Text", null, option.label),
        ),
      ),
    ),
  Tag: ({ children }: { children: ReactNode }) => createElement("Text", null, children),
}));

const ADDRESS = "0x68Ca000000000000000000000000000000000E03" as Address;

/**
 * wire 夹具（`outcomeMeta`）：真 hook 由它 + 余额 + WS 估值投影出持仓行。
 * - 同名标题的两个 standalone #5 / #6「BTC above 80k?」（slug 同为 `btc-above-80k-yes/no`，身份靠 outcomeId 区分）；
 * - question #1「Who wins?」：named #1 alice / #2 bob，fallback 腿 #9（只在持仓里出现）；
 * - #7 Recurring 且 description 不全：建不出 slug（无卖出 / 导航入口）。
 */
type WireOutcome = {
  outcome: number;
  name: string;
  description: string;
  sideSpecs: Array<{ name: string }>;
};
const YES_NO = [{ name: "Yes" }, { name: "No" }];
const wireOutcome = (outcome: number, name: string): WireOutcome => ({
  outcome,
  name,
  description: "",
  sideSpecs: YES_NO,
});
const WIRE = {
  sameTitleA: [wireOutcome(5, "BTC above 80k?")],
  sameTitleB: [wireOutcome(6, "BTC above 80k?")],
  question: [wireOutcome(1, "alice"), wireOutcome(2, "bob")],
  noSlugs: [wireOutcome(7, "Recurring")],
};
const QUESTION_WIRE = {
  question: 1,
  name: "Who wins?",
  description: "",
  namedOutcomes: [1, 2],
  settledNamedOutcomes: [],
  fallbackOutcome: 9,
};

/** 当前活跃市场（面板只用它的身份算「仅当前市场」键）。 */
function standalone(outcomeId: number): OutcomeBrowseMarket {
  return {
    identity: { kind: "standalone", outcomeId },
    outcomeId,
  } as unknown as OutcomeBrowseMarket;
}
const SAME_TITLE_A = standalone(5);
const QUESTION = {
  identity: { kind: "question", questionId: 1 },
  questionId: 1,
} as unknown as OutcomeBrowseMarket;

interface Universe {
  readonly outcomes: ReadonlyArray<WireOutcome>;
  readonly withQuestion?: boolean;
  /** 额外的 question wire（挂单「仅当前市场」question 粒度用）。 */
  readonly questions?: ReadonlyArray<typeof QUESTION_WIRE>;
  /** 估值 mark 缺失的 coin（不推它的 ctx）。 */
  readonly missingMark?: ReadonlyArray<string>;
}

// 行情 feed 的展示层按 rAF 合帧（node 环境没有 rAF）：用 setTimeout 驱动，settle 里一并落地。
vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) =>
  setTimeout(() => callback(performance.now()), 0),
);
vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) =>
  clearTimeout(handle),
);

/** 挂单 wire（WS `openOrders` 全品类同形）：spot / outcome 槽经它筛出各自的单。 */
type WireOrder = {
  oid: number;
  coin: string;
  side: "B" | "A";
  limitPx: string;
  sz: string;
  origSz: string;
  timestamp: number;
  orderType: string;
};
type PerpOpenOrderDto = NonNullable<TestPerpsRuntimeOptions["openOrders"]>[number];

const state: {
  universe: Universe;
  balances: ReadonlyArray<{ coin: string; total: string; hold: string; entryNtl: string }>;
  load: "ready" | "loading" | "error";
  /**
   * 挂单表的权威来源 = perps 挂单 feed（HTTP 兜底 `getOpenOrders`）：
   * loading = 首拉永不返回；error = 连续失败达阈值；degraded = 先成功、刷新再连续失败。
   */
  ordersLoad: "ready" | "loading" | "error" | "degraded";
  perpOrders: ReadonlyArray<PerpOpenOrderDto>;
  /** 推到 spot / outcome 共用 WS `openOrders` channel 的单（各自按 coin 品类筛）。 */
  wsOrders: ReadonlyArray<WireOrder>;
  /** 交易页当前活跃的 outcome（slug 或 coin）；`activeOutcomeMarketKeys` 由真投影从它推出。 */
  activeOutcomeCoin: string | null;
} = {
  universe: { outcomes: [] },
  balances: [],
  load: "ready",
  ordersLoad: "ready",
  perpOrders: [],
  wsOrders: [],
  activeOutcomeCoin: null,
};

function setPositions(universe: Universe, tokens: ReadonlyArray<number>): void {
  state.universe = universe;
  state.balances = tokens.map((token) => ({
    coin: `+${token}`,
    total: "10",
    hold: "0",
    entryNtl: "4",
  }));
}

/** Ready 会话（门放行），撤单经 `exchange.cancel` 替身出 wire。 */
const READY: SessionStateLike = {
  kind: "Ready",
  masterAddress: "0x68Ca000000000000000000000000000000000E03",
  agentAddress: "0x0000000000000000000000000000000000000a11",
  builderFeeApprovedTenthsOfBp: 5,
};
type SessionStateLike = { readonly kind: "Ready" } & Record<string, unknown>;
const AUTH = {
  state: READY,
  masterWallet: { address: READY["masterAddress"], custody: "local" },
  // agent 句柄：真 `useTradingSigner` 按 (account, agent) 读 registry 里预置的 signer。
  agentWallet: { address: READY["agentAddress"] },
  enable: { pending: false, step: null, phase: null, error: null },
  enableTrading: async () => true,
  connect: () => undefined,
  session: { getSnapshot: () => ({ state: READY }), subscribe: () => () => undefined },
} as unknown as AccountContextValue;

function byTestId(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

function text(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children
    .map((child) => text(child))
    .filter((part) => part !== "")
    .join(" ");
}

/** 让 React Query 的通知批（setTimeout 0）与 WS 合帧落地。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** 交易页活跃 outcome：经真写入口选中，账户活动据它算「当前市场」键。 */
function ActiveOutcomeCoin({ coin }: { readonly coin: string | null }) {
  useEffect(() => selectOutcomeCoin(coin), [coin]);
  return null;
}

/** perps 挂单 feed 的 HTTP 兜底读口：按 `state.ordersLoad` 摆首拉结果；`fail()` 之后一律拒绝。 */
function seedPerpOpenOrders(perps: TestPerpsRuntime): { readonly fail: () => void } {
  let failing = state.ordersLoad === "error";
  const getOpenOrders = vi.fn(() => {
    if (state.ordersLoad === "loading") return new Promise<never>(() => undefined);
    return failing
      ? Promise.reject(new Error("frontendOpenOrders failed"))
      : Promise.resolve(state.perpOrders);
  });
  perps.info.getOpenOrders = getOpenOrders;
  return {
    fail: () => {
      failing = true;
    },
  };
}

/** 连续失败到 feed 的判错阈值（缺省 3 次）：首拉算一次，其余经写后回读通道补齐，免得真等退避。 */
async function failPerpOpenOrdersToThreshold(perps: TestPerpsRuntime, times: number) {
  for (let attempt = 0; attempt < times; attempt += 1) {
    await act(async () => {
      // 回读失败照实上抛；这里只要它记一次失败。
      await perps.account.openOrders.refreshAll().catch(() => undefined);
    });
  }
  await settle();
}

async function renderPanel(
  active: OutcomeBrowseMarket,
  signedOut = false,
  onSellTargetSelected?: () => void,
) {
  const { universe, balances, load } = state;
  const subscriptions = new FakeSubscriptionClient();
  // 账户活动的三路挂单：perps 走 HTTP 兜底（无 WS 帧），spot / outcome 共用一条 WS `openOrders` channel。
  const perps = createTestPerpsRuntime({ markets: [{ coin: "SOL" }] });
  const perpOrders = seedPerpOpenOrders(perps);
  const spot = createTestSpotRuntime({ markets: [ETH_SPOT], sdk: subscriptions });
  const runtime = createTestOutcomeRuntime({
    subscriptions,
    info: {
      // 读失败 = 市场名单（outcomeMeta）拉不到：持仓投影无从识别，面板给错误态。
      outcomeMeta:
        load === "loading"
          ? () => new Promise<never>(() => undefined)
          : load === "error"
            ? () => Promise.reject(new Error("outcomeMeta failed"))
            : () =>
                Promise.resolve({
                  outcomes: universe.outcomes,
                  questions: [
                    ...(universe.withQuestion === true ? [QUESTION_WIRE] : []),
                    ...(universe.questions ?? []),
                  ],
                }),
      spotClearinghouseState: () => Promise.resolve({ balances }),
    },
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const platform = createTestPlatformRuntime();
  // 交易签名者：真 `useTradingSigner` 从 registry 读到它（身份与会话 READY 一致）；只摆撤单 wire 出口。
  const signer = createTestTradingSigner({
    accountAddress: "0x68Ca000000000000000000000000000000000E03" as Address,
    agentAddress: "0x0000000000000000000000000000000000000a11" as Address,
    exchange: { cancel: (action: unknown) => mocks.exchangeCancel(action) },
  });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(outcomeRuntimeSlot, runtime),
            bindRuntime(perpsRuntimeSlot, perps),
            bindRuntime(spotRuntimeSlot, spot),
            bindRuntime(platformRuntimeSlot, platform),
          ]}
        >
          <ActiveOutcomeCoin coin={state.activeOutcomeCoin} />
          <TestAccountProvider value={AUTH} signer={signer} platform={platform}>
            <TradingWriteIntentProvider renderExplainer={() => null}>
              <OutcomeAccountPanel
                address={signedOut ? undefined : ADDRESS}
                onSellTargetSelected={onSellTargetSelected}
                market={{ browseMarket: active } as unknown as ActiveOutcomeMarket}
              />
            </TradingWriteIntentProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 订阅异步建立：先让 meta / WS 订阅落地再推帧。
  await settle();
  // 实时估值走 WS：Yes mark 0.6 / No mark 0.4（缺 mark 的 coin 不推 ctx）。
  const coins = universe.outcomes.flatMap((o) => [`#${o.outcome * 10}`, `#${o.outcome * 10 + 1}`]);
  const markOf = (coin: string) => (coin.endsWith("1") ? "0.4" : "0.6");
  await act(async () => {
    subscriptions.push(
      "spotAssetCtxs",
      undefined,
      coins
        .filter((coin) => !(universe.missingMark ?? []).includes(coin))
        .map((coin) => ({ coin, markPx: markOf(coin), dayNtlVlm: "0", circulatingSupply: "0" })),
    );
    subscriptions.push("allMids", undefined, {
      mids: Object.fromEntries(coins.map((coin) => [coin, markOf(coin)])),
    });
    if (!signedOut) subscriptions.push("openOrders", { user: ADDRESS }, { orders: state.wsOrders });
  });
  await settle();
  if (state.ordersLoad === "error") await failPerpOpenOrdersToThreshold(perps, 2);
  if (state.ordersLoad === "degraded") {
    perpOrders.fail();
    await failPerpOpenOrdersToThreshold(perps, 3);
  }
  return Object.assign(renderer, { perps });
}

function rowCoins(renderer: ReturnType<typeof createRoot>): string[] {
  return renderer.container
    .queryAll((e) => String(e.props.testID ?? "").startsWith("outcome-detail-position-"))
    .map((e) => String(e.props.testID).replace("outcome-detail-position-", ""));
}

const OC_A = new OutcomeMarket({
  outcomeId: 7003,
  name: "Yes",
  questionName: "Will it ship?",
  quoteToken: "USDC",
  szDecimals: 2,
  minNotional: 1,
});
const ETH_SPOT = {
  name: "ETH",
  tokenIdx: 4,
  assetIndex: 1,
  wsCoin: "@1",
  szDecimals: 4,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0xabc",
  isCanonical: false,
  isStrict: true,
};
const OC_B = new OutcomeMarket({
  outcomeId: 7004,
  name: "Yes",
  questionName: "Will it ship?",
  quoteToken: "USDC",
  szDecimals: 2,
  minNotional: 1,
});

/** outcome 挂单 wire（Yes 侧买单）。 */
function outcomeOrder(market: OutcomeMarket, oid: number): WireOrder {
  return {
    oid,
    coin: market.yesCoin,
    side: "B",
    limitPx: "0.4",
    sz: "6",
    origSz: "10",
    timestamp: 1_770_000_000_000,
    orderType: "Limit",
  };
}

/** 其它 context 的挂单：真投影会给它们出行，但不该出现在 Outcome 面板里。 */
const PERP_ORDER: PerpOpenOrderDto = {
  oid: 1,
  coin: "SOL",
  side: "buy",
  limitPx: "180",
  sz: "2",
  origSz: "2",
  timestamp: 300,
  reduceOnly: false,
  orderType: "Limit",
  triggerCondition: "N/A",
  triggerPx: "0",
  tif: "Gtc",
  isPositionTpsl: false,
};
const SPOT_ORDER: WireOrder = {
  oid: 2,
  coin: "@1",
  side: "B",
  limitPx: "2500",
  sz: "1",
  origSz: "1",
  timestamp: 100,
  orderType: "Limit",
};

/** 挂单所属 outcome 的 universe：缺省两个 standalone；`question` = 同挂一个 question 名下。 */
function orderUniverse(question = false): Universe {
  const outcomes = [wireOutcome(OC_A.outcomeId, "Ship A"), wireOutcome(OC_B.outcomeId, "Ship B")];
  return question
    ? {
        outcomes,
        questions: [
          {
            ...QUESTION_WIRE,
            question: 2,
            name: "Will it ship?",
            namedOutcomes: [OC_A.outcomeId, OC_B.outcomeId],
            fallbackOutcome: 7009,
          },
        ],
      }
    : { outcomes };
}

function setOrders(
  load: "ready" | "loading" | "error" | "degraded",
  orders: ReadonlyArray<WireOrder> = [],
  options: { readonly perp?: ReadonlyArray<PerpOpenOrderDto>; readonly question?: boolean } = {},
): void {
  state.universe = orderUniverse(options.question);
  state.ordersLoad = load;
  state.wsOrders = orders;
  state.perpOrders = options.perp ?? [];
}

async function openOrdersTab(renderer: ReturnType<typeof createRoot>) {
  await act(async () => byTestId(renderer.container, "orders-tab")[0]!.props.onPress());
}

beforeEach(() => {
  vi.clearAllMocks();
  state.universe = { outcomes: [] };
  state.balances = [];
  state.load = "ready";
  state.ordersLoad = "ready";
  state.perpOrders = [];
  state.wsOrders = [];
  // 交易页停在 OC_A（standalone 7003）：「仅当前市场」键 = `outcome:7003`。
  state.activeOutcomeCoin = OC_A.yesCoin;
  mocks.exchangeCancel.mockImplementation(async () => ({ status: "ok" }));
  claimPendingOutcomeDirection("btc-above-80k-yes");
});

describe("OutcomeAccountPanel", () => {
  it("显示账户全部 Outcome 持仓与计数（standalone / question / fallback）", async () => {
    setPositions(
      {
        outcomes: [...WIRE.sameTitleA, ...WIRE.sameTitleB, ...WIRE.question],
        withQuestion: true,
      },
      [50, 60, 10, 91, 90],
    );
    const renderer = await renderPanel(SAME_TITLE_A);

    expect(text(byTestId(renderer.container, "positions-tab")[0]!)).toBe("Positions (5)");
    expect(rowCoins(renderer).sort()).toEqual(["+10", "+50", "+60", "+90", "+91"]);
    await act(async () => renderer.unmount());
  });

  it("仅当前市场：按市场身份过滤并同步计数，同名标题的另一市场不被带入", async () => {
    setPositions(
      {
        outcomes: [...WIRE.sameTitleA, ...WIRE.sameTitleB, ...WIRE.question],
        withQuestion: true,
      },
      [50, 60, 10, 20, 90],
    );
    const renderer = await renderPanel(SAME_TITLE_A);

    await act(async () =>
      byTestId(renderer.container, "outcome-positions-only-active-market")[0]!.props.onPress(),
    );
    expect(rowCoins(renderer)).toEqual(["+50"]);
    expect(text(byTestId(renderer.container, "positions-tab")[0]!)).toBe("Positions (1)");
    await act(async () => renderer.unmount());
  });

  it("仅当前市场（question）：含其全部结果与 fallback 腿", async () => {
    setPositions(
      { outcomes: [...WIRE.sameTitleA, ...WIRE.question], withQuestion: true },
      [50, 10, 21, 90],
    );
    const renderer = await renderPanel(QUESTION);

    await act(async () =>
      byTestId(renderer.container, "outcome-positions-only-active-market")[0]!.props.onPress(),
    );
    expect(rowCoins(renderer).sort()).toEqual(["+10", "+21", "+90"]);
    await act(async () => renderer.unmount());
  });

  it("仅当前市场筛空 → 提示文案，开关仍在可取消", async () => {
    setPositions({ outcomes: [...WIRE.sameTitleA, ...WIRE.sameTitleB] }, [60]);
    const renderer = await renderPanel(SAME_TITLE_A);

    await act(async () =>
      byTestId(renderer.container, "outcome-positions-only-active-market")[0]!.props.onPress(),
    );
    expect(byTestId(renderer.container, "outcome-positions-empty-market")).toHaveLength(1);
    expect(text(byTestId(renderer.container, "positions-tab")[0]!)).toBe("Positions (0)");
    await act(async () =>
      byTestId(renderer.container, "outcome-positions-only-active-market")[0]!.props.onPress(),
    );
    expect(rowCoins(renderer)).toEqual(["+60"]);
    await act(async () => renderer.unmount());
  });

  it("身份缺失（fallback / 无 slug）：不伪造卖出入口与导航，侧名取内核固定文案", async () => {
    setPositions({ outcomes: [...WIRE.question, ...WIRE.noSlugs], withQuestion: true }, [90, 70]);
    const renderer = await renderPanel(QUESTION);

    expect(byTestId(renderer.container, "outcome-position-sell-+90")).toHaveLength(0);
    expect(byTestId(renderer.container, "outcome-position-open-+90")).toHaveLength(0);
    expect(byTestId(renderer.container, "outcome-position-sell-+70")).toHaveLength(0);
    expect(text(byTestId(renderer.container, "outcome-detail-position-+90")[0]!)).toContain(
      "Fallback-Yes",
    );
    await act(async () => renderer.unmount());
  });

  it("Sell：把该结果 + 侧 + sell 方向交给交易面，不直接成交", async () => {
    setPositions({ outcomes: WIRE.sameTitleA }, [51]);
    const onSellTargetSelected = vi.fn();
    const renderer = await renderPanel(SAME_TITLE_A, false, onSellTargetSelected);

    await act(async () =>
      byTestId(renderer.container, "outcome-position-sell-+51")[0]!.props.onPress(),
    );
    expect(mocks.openTradeTarget).toHaveBeenCalledWith(
      { kind: "outcome", locator: "btc-above-80k-no" },
      expect.objectContaining({ openTrade: expect.any(Function) }),
    );
    // 面板本身在 Trade tab 上：选中目标即可，不再 navigate。
    mocks.openTradeTarget.mock.calls[0]?.[1].openTrade();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(claimPendingOutcomeDirection("btc-above-80k-no")).toBe("sell");
    expect(onSellTargetSelected).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("点持仓行：按详情路由约定打开对应市场（带侧 slug）", async () => {
    setPositions({ outcomes: [...WIRE.sameTitleA, ...WIRE.sameTitleB] }, [60]);
    const renderer = await renderPanel(SAME_TITLE_A);

    await act(async () =>
      byTestId(renderer.container, "outcome-position-open-+60")[0]!.props.onPress(),
    );
    // 同名标题的 slug 撞名（官方同策略：outcome id 大者胜，故落到 #6 本身）。
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/market/[...coin]",
      params: { coin: ["btc-above-80k-yes"] },
    });
    await act(async () => renderer.unmount());
  });

  it("未知数值不当零：mark 缺失时 PnL / Value 渲 —", async () => {
    setPositions({ outcomes: WIRE.sameTitleA, missingMark: ["#50"] }, [50]);
    const renderer = await renderPanel(SAME_TITLE_A);

    const row = text(byTestId(renderer.container, "outcome-detail-position-+50")[0]!);
    expect(row).toContain("—");
    expect(row).not.toContain("$0");
    await act(async () => renderer.unmount());
  });

  it("加载 / 错误 / 空 / 未登录态各自完整", async () => {
    state.load = "loading";
    let renderer = await renderPanel(SAME_TITLE_A);
    expect(byTestId(renderer.container, "outcome-positions-loading")).toHaveLength(1);
    expect(text(byTestId(renderer.container, "positions-tab")[0]!)).toBe("Positions");
    await act(async () => renderer.unmount());

    state.load = "error";
    setPositions({ outcomes: WIRE.sameTitleA }, []);
    renderer = await renderPanel(SAME_TITLE_A);
    expect(byTestId(renderer.container, "outcome-positions-error")).toHaveLength(1);
    await act(async () => renderer.unmount());

    state.load = "ready";
    renderer = await renderPanel(SAME_TITLE_A);
    expect(byTestId(renderer.container, "outcome-positions-empty")).toHaveLength(1);
    await act(async () => renderer.unmount());

    setPositions({ outcomes: WIRE.sameTitleA }, [50]);
    renderer = await renderPanel(SAME_TITLE_A, true);
    expect(rowCoins(renderer)).toEqual([]);
    expect(text(byTestId(renderer.container, "positions-tab")[0]!)).toBe("Positions (0)");
    await act(async () => renderer.unmount());
  });

  describe("Open Orders", () => {
    it("只显示账户全部 Outcome 挂单与计数，不混 perp / spot", async () => {
      setOrders("ready", [outcomeOrder(OC_A, 11), outcomeOrder(OC_B, 12), SPOT_ORDER], {
        perp: [PERP_ORDER],
      });
      const renderer = await renderPanel(SAME_TITLE_A);

      expect(text(byTestId(renderer.container, "orders-tab")[0]!)).toBe("Open Orders (2)");
      await openOrdersTab(renderer);
      expect(byTestId(renderer.container, "order-outcomes-11")).toHaveLength(1);
      expect(byTestId(renderer.container, "order-outcomes-12")).toHaveLength(1);
      expect(byTestId(renderer.container, "order-perps-1")).toHaveLength(0);
      expect(byTestId(renderer.container, "order-spot-2")).toHaveLength(0);
      await act(async () => renderer.unmount());
    });

    it("仅当前市场：按共享身份键过滤并同步计数", async () => {
      setOrders("ready", [outcomeOrder(OC_A, 11), outcomeOrder(OC_B, 12)]);
      const renderer = await renderPanel(SAME_TITLE_A);
      await openOrdersTab(renderer);

      await act(async () =>
        byTestId(renderer.container, "outcome-orders-only-active-market")[0]!.props.onPress(),
      );
      expect(byTestId(renderer.container, "order-outcomes-11")).toHaveLength(1);
      expect(byTestId(renderer.container, "order-outcomes-12")).toHaveLength(0);
      expect(text(byTestId(renderer.container, "orders-tab")[0]!)).toBe("Open Orders (1)");

      await act(async () => renderer.unmount());
    });

    it("仅当前市场（question）：与持仓同粒度，含同 question 其它结果的挂单", async () => {
      // 7003 / 7004 同挂一个 question：当前市场键覆盖该 question 名下全部 slot。
      setOrders("ready", [outcomeOrder(OC_A, 11), outcomeOrder(OC_B, 12)], { question: true });
      const renderer = await renderPanel(SAME_TITLE_A);
      await openOrdersTab(renderer);

      await act(async () =>
        byTestId(renderer.container, "outcome-orders-only-active-market")[0]!.props.onPress(),
      );
      expect(byTestId(renderer.container, "order-outcomes-11")).toHaveLength(1);
      expect(byTestId(renderer.container, "order-outcomes-12")).toHaveLength(1);

      await act(async () => renderer.unmount());
    });

    it("仅当前市场筛空 → 提示文案，开关仍在可取消", async () => {
      setOrders("ready", [outcomeOrder(OC_B, 12)]);
      const renderer = await renderPanel(SAME_TITLE_A);
      await openOrdersTab(renderer);

      await act(async () =>
        byTestId(renderer.container, "outcome-orders-only-active-market")[0]!.props.onPress(),
      );
      expect(byTestId(renderer.container, "outcome-orders-empty-market")).toHaveLength(1);
      await act(async () =>
        byTestId(renderer.container, "outcome-orders-only-active-market")[0]!.props.onPress(),
      );
      expect(byTestId(renderer.container, "order-outcomes-12")).toHaveLength(1);
      await act(async () => renderer.unmount());
    });

    it("撤单：该行 oid / 市场 / 侧交给 Outcome 撤单动作，走受门控 action + 统一反馈", async () => {
      setOrders("ready", [outcomeOrder(OC_A, 11)]);
      const renderer = await renderPanel(SAME_TITLE_A);
      await openOrdersTab(renderer);

      await act(async () =>
        byTestId(renderer.container, "order-cancel-outcomes-11")[0]!.props.onPress(),
      );
      expect(mocks.cancelOrder).toHaveBeenCalledOnce();
      // 交给统一反馈的是受门控的成品动作；跑它 = 该行 oid + 该侧资产的撤单上 wire。
      const action = mocks.cancelOrder.mock.calls[0]![0];
      await act(async () => {
        await action.run();
      });
      expect(mocks.exchangeCancel).toHaveBeenCalledExactlyOnceWith({
        cancels: [{ a: OC_A.assetIdFor("yes"), o: 11 }],
      });
      await act(async () => renderer.unmount());
    });

    it("提交中：撤单键置灰并显示 Canceling…，不可重复触发", async () => {
      // 撤单在途：wire 永不返回，真 mutation 停在 pending。
      mocks.exchangeCancel.mockImplementation(() => new Promise<never>(() => undefined));
      mocks.cancelOrder.mockImplementation(async (action) => {
        void action.run();
        return true;
      });
      setOrders("ready", [outcomeOrder(OC_A, 11)]);
      const renderer = await renderPanel(SAME_TITLE_A);
      await openOrdersTab(renderer);
      await act(async () =>
        byTestId(renderer.container, "order-cancel-outcomes-11")[0]!.props.onPress(),
      );
      await settle();

      const button = byTestId(renderer.container, "order-cancel-outcomes-11")[0]!;
      expect(button.props.disabled).toBe(true);
      expect(text(button)).toContain("Canceling…");
      await act(async () => renderer.unmount());
    });

    it("读未成不印空态：loading 转圈且 tab 不报数；error 给重试；ready 零行才是空", async () => {
      setOrders("loading");
      let renderer = await renderPanel(SAME_TITLE_A);
      expect(text(byTestId(renderer.container, "orders-tab")[0]!)).toBe("Open Orders");
      await openOrdersTab(renderer);
      expect(byTestId(renderer.container, "outcome-orders-loading")).toHaveLength(1);
      expect(byTestId(renderer.container, "outcome-orders-empty")).toHaveLength(0);
      await act(async () => renderer.unmount());

      setOrders("error");
      renderer = await renderPanel(SAME_TITLE_A);
      await openOrdersTab(renderer);
      expect(byTestId(renderer.container, "outcome-orders-error")).toHaveLength(1);
      expect(byTestId(renderer.container, "outcome-orders-empty")).toHaveLength(0);
      // 重试 = 只重打失败的权威来源（perps 挂单 HTTP 读）一次。
      const errorReads = vi.mocked(renderer.perps.info.getOpenOrders).mock.calls.length;
      await act(async () =>
        byTestId(renderer.container, "outcome-orders-error-retry")[0]!.props.onPress(),
      );
      expect(renderer.perps.info.getOpenOrders).toHaveBeenCalledTimes(errorReads + 1);
      await act(async () => renderer.unmount());

      setOrders("ready", []);
      renderer = await renderPanel(SAME_TITLE_A);
      await openOrdersTab(renderer);
      expect(byTestId(renderer.container, "outcome-orders-empty")).toHaveLength(1);
      await act(async () => renderer.unmount());
    });

    it("降级（刷新失败）：保留旧行并标明可能过期，可重试", async () => {
      setOrders("degraded", [outcomeOrder(OC_A, 11)]);
      const renderer = await renderPanel(SAME_TITLE_A);
      await openOrdersTab(renderer);

      expect(byTestId(renderer.container, "order-outcomes-11")).toHaveLength(1);
      const staleReads = vi.mocked(renderer.perps.info.getOpenOrders).mock.calls.length;
      await act(async () =>
        byTestId(renderer.container, "outcome-orders-stale-retry")[0]!.props.onPress(),
      );
      expect(renderer.perps.info.getOpenOrders).toHaveBeenCalledTimes(staleReads + 1);
      await act(async () => renderer.unmount());
    });

    it("未登录：两个 tab 同一提示，计数为 0", async () => {
      const renderer = await renderPanel(SAME_TITLE_A, true);
      expect(text(byTestId(renderer.container, "orders-tab")[0]!)).toBe("Open Orders (0)");
      await openOrdersTab(renderer);
      expect(byTestId(renderer.container, "outcome-orders-loading")).toHaveLength(0);
      expect(text(byTestId(renderer.container, "outcome-positions-panel")[0]!)).toContain(
        "Sign in to view positions and open orders",
      );
      await act(async () => renderer.unmount());
    });
  });
});
