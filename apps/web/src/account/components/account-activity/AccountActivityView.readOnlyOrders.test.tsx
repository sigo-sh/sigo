// @vitest-environment jsdom
/**
 * 共享账户活动表只读视角的 Open Orders / TWAP / Order History（vault 详情，SIGLA-986）：
 * 挂单截断计数、官方列、TWAP 筛选控件、流水不截断窗口。夹具与 `AccountActivityView.test.tsx` 同构。
 *
 * 只读路径用真子表渲染（不 stub 持仓 / 余额 / 挂单表），才能证明「没有任何写入口」；
 * 不摆 `AccountContext` / `TradingWriteIntentProvider`：真 `@sigla/account` 登录态与写意图 hook 在无 Provider 时
 * 直接抛错——只读视角碰到它们就是回归。
 */
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  historicalOrderFromEntry,
  Order,
  PerpMarket,
  Position,
  projectVisiblePositions,
  twapOrderFromActive,
} from "@sigla/perps/testing";
import type { AccountHistoricalOrderRow, AccountOpenOrderRow } from "@sigla/portfolio";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, SpotBalance } from "@sigla/spot/testing";

import {
  cleanup,
  render as renderWithI18n,
  screen,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import type { AccountActivityConfig } from "./accountActivityConfig";
import type { AccountActivityData } from "./accountActivityData";
import { AccountActivityView } from "./AccountActivityView";
import { useAccountActivityViewState } from "./useAccountActivityViewState";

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
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => false,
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
  return renderWithI18n(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime(PERPS_SEED)),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
          bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
        ]}
      >
        {ui}
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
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

/** vault 详情 Open Orders / TWAP / Order History 的官方配置（SIGLA-986）：右侧 Type + Side + Market，流水不截断。 */
const VAULT_ORDERS_CONFIG: AccountActivityConfig = {
  mode: "readOnly",
  historyRowLimit: null,
  tabs: [
    { tab: "orders", controls: ["type", "side", "market"] },
    { tab: "twap", controls: ["type", "side", "market"] },
    { tab: "orderHistory", controls: ["type", "side", "market"] },
  ],
};

function historicalRows(count: number): AccountHistoricalOrderRow[] {
  return Array.from({ length: count }, (_, index) => ({
    type: "perps" as const,
    side: "buy" as const,
    marketKey: "perp:BTC",
    marketLabel: "BTC",
    market: btcMarket,
    order: historicalOrderFromEntry({
      order: {
        oid: 1_000 + index,
        coin: "BTC",
        side: "buy",
        limitPx: "95000",
        sz: "0.1",
        origSz: "0.1",
        timestamp: 1_700_000_000_000 + index,
        reduceOnly: false,
        orderType: "Limit",
        triggerCondition: "N/A",
        triggerPx: "0.0",
        tif: "Alo",
        isPositionTpsl: false,
      },
      status: "canceled",
      statusTimestamp: 1_700_000_000_000 + index,
    }),
  }));
}

describe("AccountActivityView vault 挂单 / TWAP / 订单历史（SIGLA-986）", () => {
  it("挂单被 HL 截断时计数印 (n+)", () => {
    render(
      <Harness
        config={VAULT_ORDERS_CONFIG}
        initialTab="orders"
        data={vaultData({ openOrdersTruncated: true })}
      />,
    );

    expect(screen.getByRole("tab", { name: "Open Orders (1+)" })).toBeTruthy();
  });

  it("挂单表头与官方一致（Market / Trigger Conditions），只读无任何按钮", () => {
    render(<Harness config={VAULT_ORDERS_CONFIG} initialTab="orders" />);

    const headers = within(activePanel())
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers).toEqual([
      "Time",
      "Type",
      "Market",
      "Direction",
      "Size",
      "Original Size",
      "Order Value",
      "Price",
      "Reduce Only",
      "Trigger Conditions",
      "TP/SL",
    ]);
    expect(nonSortButtons(activePanel())).toEqual([]);
  });

  it("TWAP 右侧 Type / Side / Market；Side 筛选同时收窄行与计数", async () => {
    const twap = {
      ...NO_TWAP,
      active: {
        ...NO_TWAP.active,
        perp: [perpTwap(1, "BTC", "buy"), perpTwap(2, "ETH", "sell")],
      },
    };
    render(<Harness config={VAULT_ORDERS_CONFIG} initialTab="twap" data={vaultData({ twap })} />);

    // TWAP 行 join perp 市场：等市场元数据经 fake runtime 落地。
    expect(await screen.findByRole("tab", { name: "TWAP (2)" })).toBeTruthy();
    expect(screen.getByTestId("account-activity-twap-type")).toBeTruthy();
    expect(screen.getByTestId("account-activity-twap-market")).toBeTruthy();

    await userEvent.click(screen.getByTestId("account-activity-twap-side"));
    await userEvent.click(await screen.findByTestId("account-activity-twap-side-sell"));

    expect(twapViewProps.at(-1)?.projection.active.visibleRows.map((row) => row.baseLabel)).toEqual(
      ["ETH"],
    );
    expect(screen.getByRole("tab", { name: "TWAP (1)" })).toBeTruthy();
  });

  it("订单历史：historyRowLimit = null 时展示全部记录（不学 30 行窗口），列与官方一致", () => {
    const data = vaultData({
      activity: { ...vaultData().activity, historicalOrders: historicalRows(45) },
    });
    render(<Harness config={VAULT_ORDERS_CONFIG} initialTab="orderHistory" data={data} />);

    const rows = within(activePanel()).getAllByRole("row");
    expect(rows).toHaveLength(46);
    const headers = within(activePanel())
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers).toEqual([
      "Time",
      "Type",
      "Market",
      "Direction",
      "Size",
      "Filled Size",
      "Order Value",
      "Price",
      "Reduce Only",
      "Trigger Conditions",
      "TP/SL",
      "Status",
      "Order ID",
    ]);
    expect(within(rows[1] as HTMLElement).getByText("Long")).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText("N/A")).toBeTruthy();
  });

  it("订单历史：缺省配置仍是 30 行窗口（交易页口径不变）", () => {
    const config: AccountActivityConfig = {
      mode: "readOnly",
      tabs: [{ tab: "orderHistory", controls: [] }],
    };
    const data = vaultData({
      activity: { ...vaultData().activity, historicalOrders: historicalRows(45) },
    });
    render(<Harness config={config} initialTab="orderHistory" data={data} />);

    expect(within(activePanel()).getAllByRole("row")).toHaveLength(31);
  });
});
