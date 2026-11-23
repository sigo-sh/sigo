// @vitest-environment jsdom
/**
 * BalancesView 估值口径集成测（SIGLA-64）。
 *
 * 真 SpotRuntimeProvider + 真 HyperliquidTransport + FakeSubscriptionClient：
 * 同一 coin 的 midPx 与 markPx 故意取不同值，断言 USDC Value / PnL 走 markPx（对齐官方）。
 *
 * 取数经 harness 调真 hook（余额 / 直报价 / 拓扑索引三条细粒度门）再注入 `spotData`——
 * SIGLA-30 把取数上提给了 AccountActivityView（与 tab 上的余额计数共用一份），组件自己不再取数。
 */
import { WebSocketRequestError, type InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";

import { ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS } from "@sigla/portfolio/testing";
import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";
import {
  SpotRuntimeProvider,
  useSpotBalanceList,
  useSpotTokenDirectory,
  useSpotValuationPx,
} from "@sigla/spot";

import { act, cleanup, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { BalancesView } from "./BalancesView";

/** 宿主给的有效排序 = 表默认（USDC Value 降序）；点列头回调本文件不断言。 */
const DEFAULT_SORTING = {
  ordering: ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.balances,
  onOrderingChange: () => undefined,
};

// HYPE/USDC：mid 33.3825 vs mark 32.55（testnet 薄盘实测差 2.5%）。
const ADDRESS = "0x0000000000000000000000000000000000000001" as Address;
const MID_PX = "33.3825";
const MARK_PX = "32.55";
const WS_COIN = "@107";

const spotMeta = {
  universe: [{ name: WS_COIN, index: 107, tokens: [1, 0] }],
  tokens: [
    {
      name: "USDC",
      szDecimals: 8,
      weiDecimals: 8,
      tokenId: "0xusdc",
      isCanonical: true,
      index: 0,
    },
    {
      name: "HYPE",
      szDecimals: 2,
      weiDecimals: 8,
      tokenId: "0xhype",
      isCanonical: false,
      index: 1,
    },
  ],
};

const balances = [
  { coin: "HYPE", token: 1, total: "2.66741599", hold: "0.00000001", entryNtl: "181.91" },
];

/** 真 hook 取数 → 注入 spotData（镜像 AccountActivityView 的接线）。 */
function BalancesHarness() {
  const { balances: rows } = useSpotBalanceList(ADDRESS, ACTIVE_MARKET_DATA_DEMAND);
  const getMarkPx = useSpotValuationPx(ACTIVE_MARKET_DATA_DEMAND);
  const tokens = useSpotTokenDirectory(ACTIVE_MARKET_DATA_DEMAND);
  return (
    <BalancesView
      {...DEFAULT_SORTING}
      hideSmall={false}
      address={ADDRESS}
      spotData={{ balances: rows, getMarkPx, tokens }}
    />
  );
}

function assetCtxFrame() {
  return [
    {
      coin: WS_COIN,
      markPx: MARK_PX,
      midPx: MID_PX,
      prevDayPx: "34",
      dayNtlVlm: "1000",
      circulatingSupply: "1000000",
    },
  ];
}

function renderBalances() {
  const subscriptionClient = new FakeSubscriptionClient();
  const infoClient = {
    spotMetaAndAssetCtxs: () => Promise.resolve([spotMeta, []]),
    spotClearinghouseState: () => Promise.resolve({ balances }),
  } as unknown as InfoClient;

  const deps = {
    infoClient,
    ...subscriptionClient.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <SpotRuntimeProvider deps={deps}>
        <BalancesHarness />
      </SpotRuntimeProvider>
    </QueryClientProvider>,
  );
  return subscriptionClient;
}

afterEach(() => {
  cleanup();
});

describe("BalancesView 估值口径", () => {
  it("spotClearinghouseState 的高精度 Total/Available 按 token weiDecimals 展示", async () => {
    renderBalances();

    await waitFor(() => expect(screen.getByText("2.66741599 HYPE")).toBeTruthy());
    expect(screen.getByText("2.66741598 HYPE")).toBeTruthy();
  });

  it("USDC Value 用 markPx，不用 midPx", async () => {
    const ws = renderBalances();

    await waitFor(() => expect(ws.activeKeys()).toContain("spotAssetCtxs"));
    act(() => ws.push("spotAssetCtxs", undefined, assetCtxFrame()));

    // 2.66741599 × 32.55 = 86.8243904745
    await waitFor(() => expect(screen.getByText("$86.82")).toBeTruthy());
    // 2.66741599 × 33.3825 = 89.045…（mid 口径，不该出现）
    expect(screen.queryByText("$89.04")).toBeNull();
  });

  it("PnL/ROE 也按 markPx 估值", async () => {
    const ws = renderBalances();

    await waitFor(() => expect(ws.activeKeys()).toContain("spotAssetCtxs"));
    act(() => ws.push("spotAssetCtxs", undefined, assetCtxFrame()));

    // 86.8243908 − 181.91 = −95.0856…；ROE = −95.0856/181.91 × 100 = −52.27…%
    await waitFor(() => expect(screen.getByText("-$95.09 (-52.3%)")).toBeTruthy());
  });
});

// 新鲜度（ADR-0324，SIG-182）：数量流 spotState 与估值流 spotAssetCtxs 取最差态，任一路断流整表标陈旧。
describe("BalancesView 新鲜度", () => {
  const transient = () =>
    new WebSocketRequestError("Request timed out after 10000 ms", { request: {} });
  const permanent = () =>
    new WebSocketRequestError("WebSocket connection permanently terminated", { request: {} });

  it("fresh：无提示", async () => {
    const ws = renderBalances();
    await waitFor(() => expect(screen.getByText("2.66741599 HYPE")).toBeTruthy());
    act(() => ws.push("spotAssetCtxs", undefined, assetCtxFrame()));
    // FreshnessFrame 三态树形恒定（fresh 也留 display:contents 外层，避免态翻转整棵重挂），故断言「无非 fresh 态 + 无提示行」。
    expect(document.querySelector('[data-freshness]:not([data-freshness="fresh"])')).toBeNull();
    expect(screen.queryByTestId("freshness-notice")).toBeNull();
  });

  it("🔴 spotState 瞬时失效 ⇒ stale「Balances are delayed.」，行仍在", async () => {
    const ws = renderBalances();
    await waitFor(() => expect(screen.getByText("2.66741599 HYPE")).toBeTruthy());
    act(() => ws.failConfirmed("spotState", { user: ADDRESS }, transient()));
    expect(await screen.findByText("Balances are delayed.")).toBeTruthy();
    expect(screen.getByText("2.66741599 HYPE")).toBeTruthy();
  });

  it("🔴 只有估值流 spotAssetCtxs 丢订阅（数量流照常）⇒ 整表 lost", async () => {
    const ws = renderBalances();
    await waitFor(() => expect(screen.getByText("2.66741599 HYPE")).toBeTruthy());
    act(() => ws.failConfirmed("spotAssetCtxs", undefined, permanent()));
    expect(
      await screen.findByText("Live balance updates lost. Showing the last known values."),
    ).toBeTruthy();
  });
});
