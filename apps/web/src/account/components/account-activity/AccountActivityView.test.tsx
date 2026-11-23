// @vitest-environment jsdom
/**
 * 共享账户活动表的宿主契约：注入地址 / 行数据、只读模式、tab 集合与每 tab 右侧控件由配置决定。
 *
 * 只读路径用真子表渲染（不 stub 持仓 / 余额 / 挂单表），才能证明「没有任何写入口」；
 * 不摆 `AccountContext` / `TradingWriteIntentProvider`：真 `@sigla/account` 登录态与写意图 hook 在无 Provider 时
 * 直接抛错——只读视角碰到它们就是回归。
 */
import type { ReactElement, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  Order,
  PerpMarket,
  Position,
  projectVisiblePositions,
  twapOrderFromActive,
} from "@sigla/perps/testing";
import type { AccountOpenOrderRow } from "@sigla/portfolio";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, SpotBalance } from "@sigla/spot/testing";
import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";

import {
  act,
  cleanup,
  render as renderWithI18n,
  screen,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import type { AccountActivityConfig } from "./accountActivityConfig";
import type { AccountActivityData } from "./accountActivityData";
import { AccountActivityView } from "./AccountActivityView";
import { useAccountActivityViewState } from "./useAccountActivityViewState";

// Market 筛选改 cmdk（Popover + Command）：jsdom 缺 scrollIntoView 垫片。
Element.prototype.scrollIntoView = vi.fn();

window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

const VAULT = asAddress("0xdfc24b077bc1425ad1dea75bcb6f8158e10df303");

interface TwapViewProbe {
  readonly readOnly: boolean;
  readonly projection: {
    readonly active: { readonly visibleRows: ReadonlyArray<{ readonly baseLabel: string }> };
  };
}

const twapViewProps = vi.hoisted(() => [] as Array<TwapViewProbe>);

vi.mock("@sigla/uikit/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    params,
    children,
    to: _to,
    ...rest
  }: {
    readonly to: string;
    readonly params: { readonly locale: string; readonly _splat: string };
    readonly children: ReactNode;
  }) => (
    <a href={`/${params.locale}/trade/${params._splat}`} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("./history/TwapView", () => ({
  TwapView: (props: TwapViewProbe) => {
    twapViewProps.push(props);
    return <div data-testid="twap-view" />;
  },
}));

const btcMarket = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

/** 一份行情 ctx：只摆标记价（其余字段零值）。 */
function markCtx(markPx: string) {
  return {
    dayNtlVlm: "0",
    funding: "0",
    openInterest: "0",
    prevDayPx: markPx,
    markPx,
    midPx: markPx,
    oraclePx: markPx,
    premium: null,
  };
}

/**
 * perps 行情 / 市场读走真 hook，跑在 fake perps runtime 上：BTC / ETH 两个主 DEX 市场，
 * 标记价与中间价 BTC 101000、ETH 2000。
 */
const PERPS_SEED = {
  markets: [btcMarket, ethMarket],
  assetCtxs: { BTC: markCtx("101000"), ETH: markCtx("2000") },
  mids: { BTC: "101000", ETH: "2000" },
};

/** 主 DEX 摘要 → 契约的 `account` + `positions`（持仓按真投影 join 市场，与宿主同一条路径）。 */
function accountFixture(summary: AccountSummary | undefined) {
  const byCoin = new Map([btcMarket, ethMarket].map((market) => [market.coin, market]));
  return {
    account: { summary },
    positions: {
      rows: summary ? projectVisiblePositions([{ dex: "", account: summary }], byCoin) : [],
      read: { kind: "ready", rows: [] } as const,
    },
  };
}

const NO_TWAP: AccountActivityData["twap"] = {
  active: { perp: [], spot: [], isLoading: false },
  history: { perp: [], spot: [], isLoading: false },
  fills: { perp: [], spot: [], isLoading: false },
};

function perpTwap(twapId: number, coin: string, side: "buy" | "sell") {
  return twapOrderFromActive({
    twapId,
    state: {
      coin,
      side,
      sz: "1",
      executedSz: "0",
      executedNtl: "0",
      minutes: 30,
      randomize: false,
      reduceOnly: false,
      timestamp: 1_700_000_000_000 + twapId,
    },
  });
}

function vaultData(overrides: Partial<AccountActivityData> = {}): AccountActivityData {
  const position = new Position({
    coin: "BTC",
    signedSize: "-0.5",
    entryPrice: "100000",
    leverage: 20,
    marginMode: "isolated",
    marginUsed: "2500",
  });
  const order = new Order({
    oid: 7,
    coin: "BTC",
    side: "buy",
    limitPrice: "95000",
    size: "0.1",
    originalSize: "0.1",
    timestamp: 1_700_000_000_000,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
  });
  const openOrderRow: AccountOpenOrderRow = {
    type: "perps",
    side: "buy",
    marketKey: "perp:BTC",
    marketLabel: "BTC-USDC",
    order,
    market: btcMarket,
  };
  return {
    activity: {
      activeMarketKey: undefined,
      activeAssetKey: undefined,
      activeAssetKeys: undefined,
      activeOutcomePositionMarketKey: undefined,
      openOrders: [openOrderRow],
      fills: [],
      fundings: [],
      historicalOrders: [],
      openOrdersRead: { kind: "ready", rows: [] } as const,
      tradeHistoryRead: { kind: "ready", rows: [] } as const,
      fundingHistoryRead: { kind: "ready", rows: [] } as const,
      orderHistoryRead: { kind: "ready", rows: [] } as const,
    },
    ...accountFixture(
      new AccountSummary({
        address: VAULT,
        accountValue: "81212816",
        totalMarginUsed: "2500",
        withdrawable: "81210316",
        positions: [position],
      }),
    ),
    perpOrders: { orders: [order], isReady: true },
    spotBalances: [
      new SpotBalance({ coin: "USDC", token: 0, total: "12.5", hold: "0", entryNtl: "0" }),
    ],
    perpUsdcBalance: null,
    openOrdersTruncated: false,
    twap: NO_TWAP,
    chaseCount: 0,
    ...overrides,
  };
}

/** vault 详情的官方配置（SIGLA-983）：9 tab 中本表承担的 7 个，右侧控件逐 tab 按官方。 */
const READ_ONLY_CONFIG: AccountActivityConfig = {
  mode: "readOnly",
  tabs: [
    { tab: "balances", controls: ["asset"] },
    { tab: "positions", controls: [] },
    { tab: "orders", controls: ["type", "side", "market"] },
    { tab: "twap", controls: [] },
    { tab: "tradeHistory", controls: ["type", "side", "role", "market", "aggregate"] },
    { tab: "funding", controls: ["side", "market"] },
    { tab: "orderHistory", controls: ["type", "side", "market"] },
  ],
};

/**
 * 宿主读 spot 元数据 / 估值走真 hook，跑在空 fake spot runtime 上（无市场 / 无 token 元数据）；本文件断言
 * 不依赖它们。provider 在调用点内联，不抽包装组件（React Compiler 会 memo 子元素）。
 */
function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // provider 走 `wrapper`：`rerender` 同样留在作用域内。
  return renderWithI18n(ui, {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime(PERPS_SEED)),
            bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
            bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
          ]}
        >
          {children}
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    ),
  });
}

function Harness({
  config = READ_ONLY_CONFIG,
  initialTab,
  data = vaultData(),
}: {
  readonly config?: AccountActivityConfig;
  readonly initialTab?: string;
  readonly data?: AccountActivityData;
}) {
  const state = useAccountActivityViewState({
    config,
    defaultTab: "positions",
    persist: "none",
    initialTab,
  });
  return <AccountActivityView address={VAULT} data={data} state={state} config={config} />;
}

/** 表头排序按钮之外的任何按钮都算写入口（排序只改本地视图）。 */
function nonSortButtons(container: HTMLElement): HTMLElement[] {
  return within(container)
    .queryAllByRole("button")
    .filter((button) => !button.dataset["testid"]?.startsWith("sort-"));
}

function activePanel(): HTMLElement {
  return screen.getByRole("tabpanel");
}

afterEach(() => {
  cleanup();
  twapViewProps.length = 0;
  localStorage.clear();
});

describe("AccountActivityView 只读模式", () => {
  it("tab 集合与顺序由配置决定（无 Outcomes / Chase），默认 tab 由宿主给", () => {
    render(<Harness />);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Balances (1)",
      "Positions (1)",
      "Open Orders (1)",
      "TWAP",
      "Trade History",
      "Funding History",
      "Order History",
    ]);
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Positions (1)");
  });

  it("Positions：渲染注入的持仓行，无 Close All / 平仓 / TP/SL / 杠杆 / 分享 / 调保证金", () => {
    render(<Harness initialTab="positions" />);

    expect(within(activePanel()).getByTestId("pos-coin").textContent).toBe("BTC20x");
    expect(nonSortButtons(activePanel())).toEqual([]);
    expect(screen.queryByTestId("positions-close-all")).toBeNull();
  });

  it("Open Orders：渲染注入的挂单行，无 Cancel / Cancel All / 改单 / 切市场", () => {
    render(<Harness initialTab="orders" />);

    expect(within(activePanel()).getByTestId("order-coin").textContent).toBe("BTC");
    expect(nonSortButtons(activePanel())).toEqual([]);
    expect(screen.queryByTestId("order-cancel-btn")).toBeNull();
  });

  it("Balances：渲染注入的余额，无 Transfer / Send / Repay 列与切市场入口", () => {
    render(<Harness initialTab="balances" />);

    const headers = within(activePanel())
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers).not.toContain("Transfer");
    expect(headers).not.toContain("Send");
    expect(headers).not.toContain("Repay");
    expect(within(activePanel()).getByText("USDC")).toBeTruthy();
    expect(nonSortButtons(activePanel())).toEqual([]);
  });

  it("TWAP：注入的行 join 市场后连同只读标志交给子表，计数 = 可见运行中 TWAP", async () => {
    const twap = { ...NO_TWAP, active: { ...NO_TWAP.active, perp: [perpTwap(1, "BTC", "buy")] } };
    render(<Harness initialTab="twap" data={vaultData({ twap })} />);

    // join 市场：等市场元数据经 fake runtime 落地。
    expect(await screen.findByRole("tab", { name: "TWAP (1)" })).toBeTruthy();
    expect(twapViewProps.at(-1)?.readOnly).toBe(true);
    expect(twapViewProps.at(-1)?.projection.active.visibleRows.map((row) => row.baseLabel)).toEqual(
      ["BTC"],
    );
    expect(screen.getByRole("tab", { name: "TWAP (1)" })).toBeTruthy();
  });
});

describe("AccountActivityView 右侧控件按配置", () => {
  it.each([
    ["balances", ["account-activity-balances-asset"], ["hide-small-balances"]],
    [
      "orders",
      [
        "account-activity-open-orders-type",
        "account-activity-open-orders-side",
        "account-activity-open-orders-market",
      ],
      [],
    ],
    [
      "tradeHistory",
      [
        "account-activity-trade-history-type",
        "account-activity-trade-history-side",
        "account-activity-trade-history-role",
        "account-activity-trade-history-market",
        "account-activity-trade-history-aggregate",
      ],
      [],
    ],
    [
      "funding",
      ["account-activity-funding-history-side", "account-activity-funding-history-market"],
      ["account-activity-funding-history-type"],
    ],
  ] as const)("%s 只出现配置的控件", (tab, present, absent) => {
    render(<Harness initialTab={tab} />);

    for (const testId of present) expect(screen.getByTestId(testId)).toBeTruthy();
    for (const testId of absent) expect(screen.queryByTestId(testId)).toBeNull();
  });

  it("Trade History 的 Aggregate 是勾选框；Funding History 的 Side 选项是 All / Long / Short（官方）", async () => {
    const user = userEvent.setup();
    render(<Harness initialTab="tradeHistory" />);

    const aggregate = () => screen.getByTestId("account-activity-trade-history-aggregate");
    expect(aggregate().getAttribute("role")).toBe("checkbox");
    expect(aggregate().getAttribute("aria-checked")).toBe("true");
    await user.click(aggregate());
    expect(aggregate().getAttribute("aria-checked")).toBe("false");

    await user.click(screen.getByRole("tab", { name: "Funding History" }));
    await user.click(screen.getByTestId("account-activity-funding-history-side"));
    expect(
      ["all", "buy", "sell"].map(
        (value) => screen.getByTestId(`account-activity-funding-history-side-${value}`).textContent,
      ),
    ).toEqual(["All", "Long", "Short"]);
  });

  it("没配控件的 tab 不出控件条（本配置的 Positions 无 Side / Market）", () => {
    render(<Harness initialTab="positions" />);

    expect(screen.queryByTestId("account-activity-positions-side")).toBeNull();
    expect(screen.queryByTestId("account-activity-positions-market")).toBeNull();
    expect(document.querySelector('[data-slot="tabs-list-extra"]')).toBeNull();
  });

  it("同一 tab 换一份配置即换一组控件（Trade History 只留 Side）", () => {
    const config: AccountActivityConfig = {
      mode: "readOnly",
      tabs: [{ tab: "tradeHistory", controls: ["side"] }],
    };
    render(<Harness config={config} initialTab="tradeHistory" />);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Trade History"]);
    expect(screen.getByTestId("account-activity-trade-history-side")).toBeTruthy();
    expect(screen.queryByTestId("account-activity-trade-history-type")).toBeNull();
    expect(screen.queryByTestId("account-activity-trade-history-aggregate")).toBeNull();
  });
});

/** vault 详情的 Positions / Balances 配置（SIGLA-985）：Positions = Side + Market，Balances = Asset。 */
const VAULT_POSITIONS_CONFIG: AccountActivityConfig = {
  mode: "readOnly",
  tabs: [
    { tab: "balances", controls: ["asset"] },
    { tab: "positions", controls: ["side", "market"] },
  ],
};

/** 两个持仓：BTC 空 0.5（价值 50,500）、ETH 多 10（价值 20,000，强平价缺席）。 */
function twoPositionData(): AccountActivityData {
  const positions = [
    new Position({
      coin: "ETH",
      signedSize: "10",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "cross",
      marginUsed: "1000",
      liquidationPrice: null,
    }),
    new Position({
      coin: "BTC",
      signedSize: "-0.5",
      entryPrice: "100000",
      leverage: 20,
      marginMode: "cross",
      marginUsed: "2525",
      liquidationPrice: "150000",
    }),
  ];
  return vaultData({
    ...accountFixture(
      new AccountSummary({
        address: VAULT,
        accountValue: "100000",
        totalMarginUsed: "3525",
        withdrawable: "96475",
        positions,
      }),
    ),
  });
}

/**
 * 渲染两仓只读 Positions 并等标记价落地：排序读的是标记价**快照**（`useReadMarkSnapshot`，非响应式），
 * 帧到后需一次重渲才按真标记价排（真页面上任何读帧都会触发；这里显式 rerender 一次）。
 */
async function renderTwoPositions(): Promise<void> {
  const view = render(<Harness config={VAULT_POSITIONS_CONFIG} data={twoPositionData()} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  view.rerender(<Harness config={VAULT_POSITIONS_CONFIG} data={twoPositionData()} />);
}

function positionCoins(): string[] {
  return within(activePanel())
    .getAllByTestId("pos-coin")
    .map((cell) => cell.textContent ?? "");
}

describe("AccountActivityView 只读 Positions（vault 详情，SIGLA-985）", () => {
  it("缺省按 Position Value 降序；同列点击升 ↔ 降，点新列从升序起（官方两态）", async () => {
    const user = userEvent.setup();
    // 仓位价值按标记价投影（BTC 0.5 × 101000 > ETH 10 × 2000）。
    await renderTwoPositions();

    expect(positionCoins().map((text) => text.slice(0, 3))).toEqual(["BTC", "ETH"]);
    expect(screen.getByTestId("sort-positionValue").closest("th")?.getAttribute("aria-sort")).toBe(
      "descending",
    );

    await user.click(screen.getByTestId("sort-positionValue"));
    expect(positionCoins().map((text) => text.slice(0, 3))).toEqual(["ETH", "BTC"]);

    // 新列从升序起：BTC 0.5 < ETH 10
    await user.click(screen.getByTestId("sort-size"));
    expect(positionCoins().map((text) => text.slice(0, 3))).toEqual(["BTC", "ETH"]);
    expect(screen.getByTestId("sort-size").closest("th")?.getAttribute("aria-sort")).toBe(
      "ascending",
    );

    await user.click(screen.getByTestId("sort-size"));
    expect(positionCoins().map((text) => text.slice(0, 3))).toEqual(["ETH", "BTC"]);
    expect(screen.getByTestId("sort-size").closest("th")?.getAttribute("aria-sort")).toBe(
      "descending",
    );
  });

  it("各列可排序（含 PNL / Margin / Funding）", () => {
    render(<Harness config={VAULT_POSITIONS_CONFIG} data={twoPositionData()} />);

    for (const column of [
      "market",
      "size",
      "positionValue",
      "entryPrice",
      "markPrice",
      "pnl",
      "liquidationPrice",
      "margin",
      "funding",
    ]) {
      expect(screen.getByTestId(`sort-${column}`)).toBeTruthy();
    }
  });

  it("强平价缺席印 N/A（不是加载中的 —）", () => {
    render(<Harness config={VAULT_POSITIONS_CONFIG} data={twoPositionData()} />);

    const liq = within(activePanel())
      .getAllByTestId("pos-liq")
      .map((cell) => cell.textContent);
    expect(liq).toContain("N/A");
  });

  it("Side / Market 控件出现；Side 选项是 Long / Short；筛选同时收窄行与 tab 计数", async () => {
    const user = userEvent.setup();
    render(<Harness config={VAULT_POSITIONS_CONFIG} data={twoPositionData()} />);

    expect(screen.getByTestId("account-activity-positions-market")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Positions (2)" })).toBeTruthy();

    await user.click(screen.getByTestId("account-activity-positions-side"));
    expect(screen.getByTestId("account-activity-positions-side-buy").textContent).toBe("Long");
    await user.click(screen.getByTestId("account-activity-positions-side-sell"));

    expect(positionCoins().map((text) => text.slice(0, 3))).toEqual(["BTC"]);
    expect(screen.getByRole("tab", { name: "Positions (1)" })).toBeTruthy();
  });

  it("筛到零行：与历史表同一套「No records match your filters」+ Clear filters，清掉恢复全部", async () => {
    const user = userEvent.setup();
    await renderTwoPositions();

    // Short 只有 BTC，再把 Market 收到 ETH ⇒ 零行。
    await user.click(screen.getByTestId("account-activity-positions-side"));
    await user.click(screen.getByTestId("account-activity-positions-side-sell"));
    await user.click(screen.getByTestId("account-activity-positions-market"));
    await user.click(screen.getByTestId("account-activity-positions-market-market:perp:ETH"));

    const filteredEmpty = within(activePanel()).getByTestId("positions-filtered-empty");
    expect(filteredEmpty.textContent).toContain("No records match your filters");
    expect(within(activePanel()).queryByTestId("positions-empty")).toBeNull();

    await user.click(within(filteredEmpty).getByRole("button", { name: "Clear filters" }));

    // 清掉筛选 ⇒ 两仓都回来（行序取决于重挂后标记价快照何时回填，本例只证「恢复全部」）。
    expect(
      positionCoins()
        .map((text) => text.slice(0, 3))
        .sort(),
    ).toEqual(["BTC", "ETH"]);
  });

  it("本来就没有仓位：筛选生效也仍是「No open positions」，不给清除入口", async () => {
    const user = userEvent.setup();
    const data = vaultData({
      ...accountFixture(
        new AccountSummary({
          address: VAULT,
          accountValue: "0",
          totalMarginUsed: "0",
          withdrawable: "0",
          positions: [],
        }),
      ),
    });
    render(<Harness config={VAULT_POSITIONS_CONFIG} data={data} />);

    await user.click(screen.getByTestId("account-activity-positions-side"));
    await user.click(screen.getByTestId("account-activity-positions-side-sell"));

    expect(within(activePanel()).getByTestId("positions-empty").textContent).toBe(
      "No open positions",
    );
    expect(within(activePanel()).queryByTestId("positions-filtered-empty")).toBeNull();
  });
});

describe("AccountActivityView 只读 Balances 的 USDC (Perps) 行（SIGLA-985）", () => {
  const perpUsdcBalance = {
    total: new BigNumber("81210154.114"),
    available: new BigNumber("81190599.505"),
  };

  it("perp 侧 USDC 与 spot 余额并列，计数含它", () => {
    render(
      <Harness
        config={VAULT_POSITIONS_CONFIG}
        initialTab="balances"
        data={vaultData({ perpUsdcBalance })}
      />,
    );

    expect(screen.getByRole("tab", { name: "Balances (2)" })).toBeTruthy();
    const panel = activePanel();
    expect(within(panel).getByText("USDC (Perps)")).toBeTruthy();
    expect(within(panel).getByText("81,210,154.11 USDC")).toBeTruthy();
    expect(within(panel).getByText("81,190,599.51 USDC")).toBeTruthy();
    expect(within(panel).getByText("$81,210,154.11")).toBeTruthy();
  });

  it("Hide Balances 开也不遮：只读视角是 vault / 第三方的公开数据，不是「我的钱」（SIGLA-1036）", () => {
    act(() => setHideBalances(true));
    try {
      render(
        <Harness
          config={VAULT_POSITIONS_CONFIG}
          initialTab="balances"
          data={vaultData({ perpUsdcBalance })}
        />,
      );
      const panel = activePanel();
      expect(within(panel).getByText("81,210,154.11 USDC")).toBeTruthy();
      expect(within(panel).queryByText(BALANCE_MASK)).toBeNull();
    } finally {
      act(() => setHideBalances(false));
    }
  });

  it("交互视角（当前账户）不给 perp 行：Balances 行集不变", () => {
    render(<Harness config={VAULT_POSITIONS_CONFIG} initialTab="balances" />);

    expect(screen.getByRole("tab", { name: "Balances (1)" })).toBeTruthy();
    expect(screen.queryByText("USDC (Perps)")).toBeNull();
  });
});
