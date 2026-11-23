// @vitest-environment jsdom
/**
 * 共享账户活动表的表头排序对齐官方 HL（`docs/spikes/hl-account-panel-columns/FINDINGS.md`「排序」）：
 * 每张表都有默认降序列并高亮，点列头只在升 / 降两态间切换、换列从升序起，没有「不排序」态。
 *
 * 走只读配置（vault 详情）用真子表渲染：排序接线（偏好 ?? 表默认 → 投影行序 + 表头 aria-sort）
 * 与可写视角是同一条，只读路径不必再 stub 写意图 hook。
 */
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot, type AccountSummary } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  Fill,
  fundingEventFromDto,
  HistoricalOrder,
  Order,
  PerpMarket,
  projectVisiblePositions,
} from "@sigla/perps/testing";
import type {
  AccountFillRow,
  AccountFundingRow,
  AccountHistoricalOrderRow,
  AccountOpenOrderRow,
} from "@sigla/portfolio";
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

vi.mock("@sigla/uikit/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => false,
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

const READ_ONLY_CONFIG: AccountActivityConfig = {
  mode: "readOnly",
  tabs: [
    { tab: "balances", controls: [] },
    { tab: "orders", controls: [] },
    { tab: "tradeHistory", controls: [] },
    { tab: "funding", controls: [] },
    { tab: "orderHistory", controls: [] },
  ],
};

function vaultData(overrides: Partial<AccountActivityData> = {}): AccountActivityData {
  return {
    activity: {
      activeMarketKey: undefined,
      activeAssetKey: undefined,
      activeAssetKeys: undefined,
      activeOutcomePositionMarketKey: undefined,
      openOrders: [],
      fills: [],
      fundings: [],
      historicalOrders: [],
      openOrdersRead: { kind: "ready", rows: [] } as const,
      tradeHistoryRead: { kind: "ready", rows: [] } as const,
      fundingHistoryRead: { kind: "ready", rows: [] } as const,
      orderHistoryRead: { kind: "ready", rows: [] } as const,
    },
    ...accountFixture(undefined),
    perpOrders: { orders: [], isReady: true },
    spotBalances: [
      new SpotBalance({ coin: "USDC", token: 0, total: "12.5", hold: "0", entryNtl: "0" }),
    ],
    perpUsdcBalance: null,
    openOrdersTruncated: false,
    twap: {
      active: { perp: [], spot: [], isLoading: false },
      history: { perp: [], spot: [], isLoading: false },
      fills: { perp: [], spot: [], isLoading: false },
    },
    chaseCount: 0,
    ...overrides,
  };
}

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
  initialTab,
  data = vaultData(),
}: {
  readonly initialTab?: string;
  readonly data?: AccountActivityData;
}) {
  const state = useAccountActivityViewState({
    config: READ_ONLY_CONFIG,
    persist: "none",
    initialTab,
  });
  return (
    <AccountActivityView address={VAULT} data={data} state={state} config={READ_ONLY_CONFIG} />
  );
}

function activePanel(): HTMLElement {
  return screen.getByRole("tabpanel");
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("AccountActivityView 表头排序（官方两态 + 每表默认降序列）", () => {
  const markets = { BTC: btcMarket, ETH: ethMarket } as const;

  function openOrder(coin: "BTC" | "ETH", oid: number, size: string, price: string) {
    const order = new Order({
      oid,
      coin,
      side: "buy",
      limitPrice: price,
      size,
      originalSize: size,
      timestamp: 1_700_000_000_000 + oid,
      reduceOnly: false,
      orderType: "Limit",
      triggerCondition: "N/A",
      triggerPrice: "0",
      tif: "Gtc",
      isPositionTpsl: false,
    });
    const row: AccountOpenOrderRow = {
      type: "perps",
      side: "buy",
      marketKey: `perp:${coin}`,
      marketLabel: `${coin}-USDC`,
      order,
      market: markets[coin],
    };
    return row;
  }

  function fill(coin: "BTC" | "ETH", tid: number, timestamp: number): AccountFillRow {
    return {
      type: "perps",
      side: "buy",
      role: "maker",
      marketKey: `perp:${coin}`,
      marketLabel: `${coin}-USDC`,
      market: markets[coin],
      fill: new Fill({
        oid: tid,
        tid,
        coin,
        side: "buy",
        price: "100",
        size: "1",
        timestamp,
        dir: "Open Long",
        fee: "0",
        closedPnl: "0",
        hash: "0x0",
      }),
    };
  }

  function funding(coin: "BTC" | "ETH", time: number): AccountFundingRow {
    return {
      type: "perps",
      side: "buy",
      marketKey: `perp:${coin}`,
      marketLabel: `${coin}-USDC`,
      market: markets[coin],
      id: `${coin}-${String(time)}`,
      event: fundingEventFromDto({
        time,
        coin,
        usdc: "1",
        szi: "1",
        fundingRate: "0.0001",
      }),
    };
  }

  function historicalOrder(
    coin: "BTC" | "ETH",
    oid: number,
    statusTimestamp: number,
  ): AccountHistoricalOrderRow {
    return {
      type: "perps",
      side: "buy",
      marketKey: `perp:${coin}`,
      marketLabel: `${coin}-USDC`,
      market: markets[coin],
      order: new HistoricalOrder({
        oid,
        coin,
        side: "buy",
        limitPrice: "100",
        size: "1",
        originalSize: "1",
        timestamp: statusTimestamp,
        reduceOnly: false,
        orderType: "Limit",
        triggerCondition: "N/A",
        triggerPrice: "0",
        tif: "Gtc",
        isPositionTpsl: false,
        status: "canceled",
        statusTimestamp,
      }),
    };
  }

  function dataWith(activity: Partial<AccountActivityData["activity"]>): AccountActivityData {
    const base = vaultData();
    return vaultData({ activity: { ...base.activity, ...activity } });
  }

  /** 第 `column` 列（0 起）各行文本。 */
  function columnTexts(column: number): string[] {
    return within(activePanel())
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[column]?.textContent ?? "");
  }

  function ariaSort(header: string): string | null {
    return within(activePanel())
      .getByRole("columnheader", { name: header })
      .getAttribute("aria-sort");
  }

  it("Open Orders 缺省按 Order Value 降序并高亮；同列升 ↔ 降不回到「不排序」", async () => {
    const user = userEvent.setup();
    // ETH 1 × 2,000 = 2,000 < BTC 0.1 × 95,000 = 9,500；输入顺序故意反着放
    const data = dataWith({
      openOrders: [openOrder("ETH", 1, "1", "2000"), openOrder("BTC", 2, "0.1", "95000")],
    });
    render(<Harness initialTab="orders" data={data} />);

    expect(columnTexts(2)).toEqual(["BTC", "ETH"]);
    expect(ariaSort("Order Value")).toBe("descending");

    await user.click(screen.getByTestId("sort-price"));
    expect(columnTexts(2)).toEqual(["ETH", "BTC"]);
    expect(ariaSort("Price")).toBe("ascending");
    expect(ariaSort("Order Value")).toBe("none");

    await user.click(screen.getByTestId("sort-price"));
    expect(columnTexts(2)).toEqual(["BTC", "ETH"]);
    expect(ariaSort("Price")).toBe("descending");

    await user.click(screen.getByTestId("sort-price"));
    expect(ariaSort("Price")).toBe("ascending");
  });

  it("Trade / Funding / Order History 缺省按 Time 降序并高亮（输入是升序也照排）", async () => {
    const user = userEvent.setup();
    const data = dataWith({
      fills: [fill("ETH", 1, 1_000), fill("BTC", 2, 2_000)],
      fundings: [funding("ETH", 1_000), funding("BTC", 2_000)],
      historicalOrders: [historicalOrder("ETH", 1, 1_000), historicalOrder("BTC", 2, 2_000)],
    });
    render(<Harness initialTab="tradeHistory" data={data} />);

    expect(columnTexts(1)).toEqual(["BTC", "ETH"]);
    expect(ariaSort("Time")).toBe("descending");

    await user.click(screen.getByRole("tab", { name: "Funding History" }));
    expect(columnTexts(1)).toEqual(["BTC", "ETH"]);
    expect(ariaSort("Time")).toBe("descending");

    await user.click(screen.getByRole("tab", { name: "Order History" }));
    expect(columnTexts(2)).toEqual(["BTC", "ETH"]);
    expect(ariaSort("Time")).toBe("descending");

    // 点默认列：降 → 升（两态，不经过「不排序」）
    await user.click(screen.getByTestId("sort-time"));
    expect(columnTexts(2)).toEqual(["ETH", "BTC"]);
    expect(ariaSort("Time")).toBe("ascending");
  });

  it("Balances 缺省高亮 USDC Value 降序", () => {
    render(<Harness initialTab="balances" />);

    expect(ariaSort("USDC Value")).toBe("descending");
  });
});
