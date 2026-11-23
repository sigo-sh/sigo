// @vitest-environment jsdom
import type { ReactElement, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type ActiveDialog } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  PerpMarket,
  Position,
  projectVisiblePositions,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import {
  ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS,
  POSITION_SORT_COLUMNS,
} from "@sigla/portfolio/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";
import { BALANCE_MASK } from "@sigla/trade-settings";

import {
  act,
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
} from "@/platform/i18n/renderWithI18n.fixture";

import { ForeignAccountScope } from "../../../balance-privacy/ForeignAccountScope";
import { PositionsView, ReadOnlyPositionsView } from "./PositionsView";

const mocks = vi.hoisted(() => ({
  market: undefined as PerpMarket | undefined,
  /** fake perps runtime 的市场摆设；缺省 = `[market]`（同表多市场的用例显式给）。 */
  markets: undefined as ReadonlyArray<PerpMarket> | undefined,
  position: undefined as Position | undefined,
  summary: undefined as AccountSummary | undefined,
  hideBalances: false,
  // SIGLA-1224：mark 与盘口 mid 故意给不同值，用来证伪「宿主把 mark 当 mid 传进平仓弹窗」。
  // 主 DEX `allMids` 与 HIP-3 dex 的 `allMids(dex)` 各推一份 mid（`undefined` = 该帧不推），证明宿主把
  // market.perpDex 原样转发给 useMarketMid（而不是落回主 DEX，也不退回 mark）。
  marketMid: "1904.7" as string | undefined,
  dexMarketMid: "1904.7" as string | undefined,
  active: null as ActiveDialog,
  capturedMid: {
    limitClose: undefined as string | undefined,
    marketClose: undefined as string | undefined,
    reverse: undefined as string | undefined,
  },
}));

const MASTER = asAddress("0x0000000000000000000000000000000000000001");

/** 标记价（各币相同，1904.7）：其余 ctx 字段零值。 */
/** 抵押币符号经真 spot token 目录反查：主 DEX USDC（0）、HIP-3 `xyz` 的 USDH（1452）。 */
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

const MARK_PX = "1904.7";
function markCtx() {
  return {
    dayNtlVlm: "0",
    funding: "0",
    openInterest: "0",
    prevDayPx: MARK_PX,
    markPx: MARK_PX,
    midPx: MARK_PX,
    oraclePx: MARK_PX,
    premium: null,
  };
}

/** 最近一次挂载的 fake perps runtime（断言订阅用）。 */
let perpsRuntime: TestPerpsRuntime | undefined;

/** perps 行情读走真 hook：市场 / 标记价 / 主 DEX 与 HIP-3 dex 的 mid 都摆在 fake runtime 上。 */
function createPerpsRuntime(): TestPerpsRuntime {
  const markets = mocks.markets ?? (mocks.market ? [mocks.market] : []);
  const mids: Record<string, string> = {};
  for (const market of markets) {
    const mid = market.perpDex === null ? mocks.marketMid : mocks.dexMarketMid;
    if (mid !== undefined) mids[market.coin] = mid;
  }
  perpsRuntime = createTestPerpsRuntime({
    markets,
    assetCtxs: Object.fromEntries(markets.map((market) => [market.coin, markCtx()])),
    mids,
    // HIP-3 dex `xyz` 的抵押币是 USDH（token index 1452）；主 DEX 恒 USDC（index 0）。
    collateralTokens: { xyz: 1452 },
  });
  return perpsRuntime;
}

/**
 * 账户走 `TestAccountProvider`（杠杆弹窗是写路径，作用于当前签名账户——它读登录态是对的，表本身不读；
 * 不预置 signer）；写门经真 `TradingWriteIntentAdapterProvider` 恒 Ready。纯折叠核（createTradingWriteAction）
 * 与入口动作都是**真的**。回执的授权类 effect 执行器读同一份会话（命令 no-op），本测试不覆盖 effect
 * （见 useOrderReceiptPresenter.test）。provider 走 `wrapper`，`rerender` 同样留在作用域内。
 */
function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const runtime = createPerpsRuntime();
  return renderWithI18n(ui, {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(perpsRuntimeSlot, runtime),
            bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ tokens: SPOT_TOKENS })),
          ]}
        >
          <TestAccountProvider account={MASTER} agent={null}>
            <TradingWriteIntentAdapterProvider
              gateKind="Ready"
              guard={() => true}
              requestEnableTrading={vi.fn()}
              connect={vi.fn()}
            >
              {children}
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    ),
  });
}

/**
 * 渲染并等行情落地：订阅在微任务里建立、帧随后推到（含 rAF 合帧）；排序读的标记价是**快照**
 * （非响应式），帧到后重渲一次（真页面上任何读帧都会触发）。
 */
async function renderSettled(ui: ReactElement) {
  const view = render(ui);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  view.rerender(ui);
  return view;
}

vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => mocks.hideBalances,
}));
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
vi.mock("./usePositionActions", () => ({
  usePositionActions: () => ({
    active: mocks.active,
    pending: {
      fixedTpsl: false,
      limit: false,
      market: false,
      reverse: false,
      tpsl: false,
    },
    dispatch: vi.fn(),
    dismiss: vi.fn(),
  }),
}));
// 三个平仓宿主拿到的 mid 全程不渲染、只记录——证伪用，见下方「mid 口径」describe。
vi.mock("./close/LimitCloseDialog", () => ({
  LimitCloseDialog: ({ mid }: { mid: string | undefined }) => {
    mocks.capturedMid.limitClose = mid;
    return null;
  },
}));
vi.mock("./close/MarketCloseDialog", () => ({
  MarketCloseDialog: ({ mid }: { mid: string | undefined }) => {
    mocks.capturedMid.marketClose = mid;
    return null;
  },
}));
vi.mock("./close/ReverseDialog", () => ({
  ReverseDialog: ({ mid }: { mid: string | undefined }) => {
    mocks.capturedMid.reverse = mid;
    return null;
  },
}));
vi.mock("./close/TrailingStopCloseDialog", () => ({ TrailingStopCloseDialog: () => null }));
vi.mock("./margin/MarginAdjustDialog", () => ({ MarginAdjustDialog: () => null }));
vi.mock("../performanceShare", () => ({
  PerformanceShareDialog: () => null,
}));
vi.mock("./tpsl/PositionTpslCell", () => ({ PositionTpslCell: () => null }));
vi.mock("./tpsl/PositionTpslFlows", () => ({
  FixedPositionTpslFlow: () => null,
  PositionTpslFlow: () => null,
}));

afterEach(() => {
  cleanup();
  mocks.hideBalances = false;
  mocks.markets = undefined;
  mocks.marketMid = "1904.7";
  mocks.dexMarketMid = "1904.7";
  perpsRuntime = undefined;
  mocks.active = null;
  mocks.capturedMid = { limitClose: undefined, marketClose: undefined, reverse: undefined };
});

/** 共享表注入的数据：持仓按真投影解析 market（与 AccountActivityView 同一条路径）。 */
function injectedPositions() {
  return {
    positions: projectVisiblePositions(
      mocks.summary ? [{ dex: "", account: mocks.summary }] : [],
      new Map(mocks.market ? [[mocks.market.coin, mocks.market]] : []),
    ),
    summary: mocks.summary,
    read: { kind: "ready", rows: [] } as const,
  };
}

/** 宿主给的有效排序 = 表默认（Position Value 降序）；点列头回调由各用例按需断言。 */
function defaultSorting(onOrderingChange: (column: string) => void = vi.fn()) {
  return { ordering: ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.positions, onOrderingChange };
}

const NO_PERP_ORDERS = { orders: [], isReady: true };

function renderPositions(onCloseAll: () => void = vi.fn()) {
  return renderSettled(
    <PositionsView
      {...injectedPositions()}
      perpOrders={NO_PERP_ORDERS}
      onCloseAll={onCloseAll}
      sorting={defaultSorting()}
    />,
  );
}

describe("PositionsView", () => {
  it("使用 Market 表头与 canonical market cell，并保留切市场 accessible name", async () => {
    mocks.market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "cross",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });

    await renderPositions();

    expect(screen.getByRole("columnheader", { name: "Market" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Coin" })).toBeNull();
    expect(screen.getByRole("button", { name: "Switch to ETH" }).textContent).toContain("ETH");
  });

  it("点击行内杠杆徽标打开 Adjust Leverage 弹窗", async () => {
    mocks.market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "cross",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });

    await renderPositions();
    fireEvent.click(screen.getByRole("button", { name: "20x" }));

    expect(await screen.findByRole("heading", { name: "Adjust Leverage" })).toBeTruthy();
  });

  it("持仓价格、Position Value 与 PNL 使用共享 ROUND_HALF_UP 展示契约", async () => {
    mocks.market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    const positionSize = new BigNumber("1135.755").dividedBy("1904.7").toFixed();
    mocks.position = new Position({
      coin: "ETH",
      signedSize: positionSize,
      entryPrice: "1904.96",
      leverage: 20,
      marginMode: "cross",
      liquidationPrice: "1868.7789075489",
      // 半位样本：HL testnet 实测 marginUsed 7.797796，官方 UI 渲 $7.80（floor 会渲 $7.79）
      marginUsed: "7.797796",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });

    await renderPositions();

    expect(screen.getByTestId("pos-entry").textContent).toBe("1,905.0");
    expect(screen.getByTestId("pos-liq").textContent).toBe("1,868.8");
    expect(screen.getByTestId("pos-liq").firstElementChild?.classList).toContain("text-foreground");
    expect(screen.getByTestId("pos-liq").firstElementChild?.classList).not.toContain("text-short");
    expect(screen.getByTestId("pos-value").textContent).toContain("1,135.76");
    expect(screen.getByTestId("pos-pnl").textContent).toContain("-$0.16");
    expect(screen.getByTestId("pos-margin").textContent).toContain("$7.80");
  });

  it("Entry / Liq 以自身量级定小数位，不随 mid 是否到达而丢有效位（SIGLA-1306）", async () => {
    mocks.market = new PerpMarket({
      coin: "BTC",
      assetIndex: 0,
      szDecimals: 5,
      maxLeverage: 40,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "BTC",
      signedSize: "1",
      entryPrice: "82493.0",
      leverage: 10,
      marginMode: "cross",
      liquidationPrice: "4204.4",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });

    // mid 未到（首帧）：entry/liq 不再借道 mid，结果应与稳态逐字一致。
    mocks.marketMid = undefined;
    mocks.dexMarketMid = undefined;
    const { unmount } = await renderPositions();
    expect(screen.getByTestId("pos-entry").textContent).toBe("82,493");
    expect(screen.getByTestId("pos-liq").textContent).toBe("4,204.4");
    unmount();

    // mid 已到（稳态）：mid 量级（~82,103）与强平价（4,204）不同，旧实现会把 Liq 舍到 mid 的 0 位小数。
    mocks.marketMid = "82103";
    mocks.dexMarketMid = "82103";
    await renderPositions();
    expect(screen.getByTestId("pos-entry").textContent).toBe("82,493");
    expect(screen.getByTestId("pos-liq").textContent).toBe("4,204.4");
  });

  it("mid 未就绪（冷加载）时 Entry / Liq 已是最终精度，不先补成 maxDp 位（SIGLA-1228）", async () => {
    mocks.market = new PerpMarket({
      coin: "AVAX",
      assetIndex: 6,
      szDecimals: 2,
      maxLeverage: 10,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "AVAX",
      signedSize: "-1.5",
      entryPrice: "10.065",
      leverage: 5,
      marginMode: "isolated",
      liquidationPrice: "10.538",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });
    mocks.marketMid = undefined;
    mocks.dexMarketMid = undefined;

    await renderPositions();

    expect(screen.getByTestId("pos-entry").textContent).toBe("10.065");
    expect(screen.getByTestId("pos-liq").textContent).toBe("10.538");
  });

  it("HIP-3 行与主 DEX 行同表：Position Value 单位取所属 DEX 抵押币，PnL 对着自己 DEX 的切片算（SIGLA-1076）", async () => {
    const eth = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    const tsla = new PerpMarket({
      coin: "xyz:TSLA",
      assetIndex: 110_001,
      szDecimals: 3,
      maxLeverage: 10,
      onlyIsolated: true,
      isDelisted: false,
      perpDex: "xyz",
    });
    const ethPosition = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "cross",
    });
    const tslaPosition = new Position({
      coin: "xyz:TSLA",
      signedSize: "0.04",
      entryPrice: "1900",
      leverage: 10,
      marginMode: "isolated",
      marginUsed: "7.6",
    });
    mocks.markets = [eth, tsla];
    const account = (positions: ReadonlyArray<Position>) =>
      new AccountSummary({
        address: asAddress("0x0000000000000000000000000000000000000001"),
        accountValue: "10000",
        totalMarginUsed: "0",
        withdrawable: "10000",
        positions,
      });
    await renderSettled(
      <PositionsView
        positions={projectVisiblePositions(
          [
            { dex: "", account: account([ethPosition]) },
            { dex: "xyz", account: account([tslaPosition]) },
          ],
          new Map([
            ["ETH", eth],
            ["xyz:TSLA", tsla],
          ]),
        )}
        summary={undefined}
        read={{ kind: "ready", rows: [] }}
        perpOrders={NO_PERP_ORDERS}
        onCloseAll={vi.fn()}
        sorting={defaultSorting()}
      />,
    );

    const values = screen.getAllByTestId("pos-value").map((cell) => cell.textContent);
    expect(values).toEqual(["1,904.70USDC", "76.19USDH"]);
    // mark 1904.7 vs entry 1900：0.04 × 4.7 = +$0.19
    expect(screen.getAllByTestId("pos-pnl")[1]?.textContent).toContain("+$0.19");
  });

  it("隐藏余额（ADR-0137）遮罩 Position Value / Margin / PNL，价格与 Isolated/Cross 标签不遮", async () => {
    mocks.market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "cross",
      marginUsed: "95",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });
    mocks.hideBalances = true;

    await renderPositions();

    expect(screen.getByTestId("pos-value").textContent).toBe(BALANCE_MASK);
    expect(screen.getByTestId("pos-pnl").textContent).toBe(BALANCE_MASK);
    expect(screen.getByTestId("pos-margin").textContent).toContain(BALANCE_MASK);
    expect(screen.getByTestId("pos-margin").textContent).toContain("Cross");
    expect(screen.getByTestId("pos-entry").textContent).toBe("1,900.0");
    // 资金费是金额（SIGLA-1036）：主值遮掉、去涨跌色、明细 tooltip 不出。
    const funding = screen.getByTestId("pos-funding");
    expect(funding.textContent).toBe(BALANCE_MASK);
    expect(funding.innerHTML).not.toMatch(/text-(long|short)/);
  });

  it("有仓位时 Close All 列头是唯一可操作入口", async () => {
    const onCloseAll = vi.fn();
    mocks.market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "cross",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });

    await renderPositions(onCloseAll);
    fireEvent.click(screen.getByTestId("positions-close-all"));

    expect(onCloseAll).toHaveBeenCalledOnce();
    expect(screen.getAllByTestId("positions-close-all")).toHaveLength(1);
  });

  it("行内平仓入口是 Limit / Market / Trailing / Reverse 四个，顺序与官方一致（SIGLA-541）", async () => {
    mocks.market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "cross",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });

    await renderPositions();

    const actions = [...screen.getByTestId("pos-close").querySelectorAll("button")].map(
      (button) => button.dataset["testid"],
    );
    expect(actions).toEqual([
      "pos-close-limit",
      "pos-close-market",
      "pos-close-trailing",
      "pos-reverse",
    ]);
  });

  it("无仓位时照常出表头（官方），空态在表头下跨全列，Close All 置灰不可点", async () => {
    mocks.market = undefined;
    mocks.position = undefined;
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [],
    });

    await renderPositions();

    expect(screen.getAllByRole("columnheader")).toHaveLength(11);
    expect((screen.getByTestId("positions-close-all") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("positions-empty").textContent).toBe("No open positions");
  });

  it("宿主给了筛到零行的空态：替代「No open positions」（只读视角同槽位，见 AccountActivityView.test）", async () => {
    await renderSettled(
      <PositionsView
        positions={[]}
        summary={undefined}
        read={{ kind: "ready", rows: [] }}
        filteredEmpty={<div data-testid="positions-filtered-empty" />}
        perpOrders={NO_PERP_ORDERS}
        onCloseAll={vi.fn()}
        sorting={defaultSorting()}
      />,
    );

    expect(screen.getByTestId("positions-filtered-empty")).toBeTruthy();
    expect(screen.queryByTestId("positions-empty")).toBeNull();
  });

  it("Funding 格主值取 sinceOpen，悬停给 all-time / since change 明细（付为负，同主值口径）", async () => {
    mocks.market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "cross",
      // HL 口径正值=已付：allTime 已付 1.255、sinceOpen 已付 0.126199、sinceChange 已收 0.02
      cumFunding: { allTime: "1.255", sinceOpen: "0.126199", sinceChange: "-0.02" },
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });

    await renderPositions();

    const trigger = screen.getByText("-$0.13");
    fireEvent.pointerMove(trigger);
    fireEvent.pointerEnter(trigger);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("All-time: -$1.26");
    expect(tooltip.textContent).toContain("Since change: $0.02");
  });
});

describe("PositionsView 排序（交互视角）", () => {
  /** ETH 多 2（价值 2 × 1904.7）、BTC 空 0.5（价值 0.5 × 1904.7，摆的 mark 各币相同）。 */
  function twoPositions() {
    const eth = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    const btc = new PerpMarket({
      coin: "BTC",
      assetIndex: 0,
      szDecimals: 5,
      maxLeverage: 40,
      onlyIsolated: false,
      isDelisted: false,
    });
    const positions = [
      new Position({
        coin: "BTC",
        signedSize: "-0.5",
        entryPrice: "1900",
        leverage: 20,
        marginMode: "cross",
      }),
      new Position({
        coin: "ETH",
        signedSize: "2",
        entryPrice: "1800",
        leverage: 20,
        marginMode: "cross",
      }),
    ];
    const summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions,
    });
    mocks.markets = [eth, btc];
    return {
      positions: projectVisiblePositions(
        [{ dex: "", account: summary }],
        new Map([
          ["ETH", eth],
          ["BTC", btc],
        ]),
      ),
      summary,
      read: { kind: "ready", rows: [] } as const,
    };
  }

  const coins = (): string[] =>
    screen.getAllByTestId("pos-coin").map((cell) => cell.textContent?.slice(0, 3) ?? "");

  it("缺省按 Position Value 降序并高亮该列；数值列可排，TP/SL 与 Close All 不可排", async () => {
    await renderSettled(
      <PositionsView
        {...twoPositions()}
        perpOrders={NO_PERP_ORDERS}
        onCloseAll={vi.fn()}
        sorting={defaultSorting()}
      />,
    );

    // 官方末两列：Close All 在 TP/SL 之前；无强平价印官方 N/A
    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
    expect(headers.slice(-3)).toEqual(["Funding", "Close All", "TP/SL"]);
    expect(screen.getAllByTestId("pos-liq").map((cell) => cell.textContent)).toEqual([
      "N/A",
      "N/A",
    ]);
    expect(coins()).toEqual(["ETH", "BTC"]);
    expect(screen.getByTestId("sort-positionValue").closest("th")?.getAttribute("aria-sort")).toBe(
      "descending",
    );
    for (const column of POSITION_SORT_COLUMNS) {
      expect(screen.getByTestId(`sort-${column}`)).toBeTruthy();
    }
    expect(screen.getByRole("columnheader", { name: "TP/SL" }).getAttribute("aria-sort")).toBe(
      null,
    );
    expect(screen.getByTestId("positions-close-all").closest("th")?.getAttribute("aria-sort")).toBe(
      null,
    );
  });

  it("按宿主给的有效排序排行，点列头把列 id 交回宿主", async () => {
    const onOrderingChange = vi.fn();
    await renderSettled(
      <PositionsView
        {...twoPositions()}
        perpOrders={NO_PERP_ORDERS}
        onCloseAll={vi.fn()}
        sorting={{ ordering: { column: "entryPrice", direction: "desc" }, onOrderingChange }}
      />,
    );

    // Entry 降序：BTC 1900 > ETH 1800（与缺省的 Position Value 降序相反）
    expect(coins()).toEqual(["BTC", "ETH"]);
    expect(screen.getByTestId("sort-entryPrice").closest("th")?.getAttribute("aria-sort")).toBe(
      "descending",
    );
    fireEvent.click(screen.getByTestId("sort-market"));
    expect(onOrderingChange).toHaveBeenCalledWith("market");
  });
});

describe("ReadOnlyPositionsView（第三方地址视角）", () => {
  it("同列同格式，但不渲染任何写入口（杠杆 / 切币 / 分享 / 调保证金 / TP/SL / 平仓）", async () => {
    mocks.market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "ETH",
      signedSize: "-2",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "isolated",
      marginUsed: "190",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000002"),
      accountValue: "10000",
      totalMarginUsed: "190",
      withdrawable: "9810",
      positions: [mocks.position],
    });

    render(<ReadOnlyPositionsView {...injectedPositions()} sorting={defaultSorting()} />);

    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Market",
      "Size",
      "Position Value",
      "Entry Price",
      "Mark Price",
      "PNL (ROE %)",
      "Liq. Price",
      "Margin",
      "Funding",
    ]);
    expect(screen.getByTestId("pos-coin").textContent).toBe("ETH20x");
    expect(screen.getByTestId("pos-leverage").textContent).toBe("20x");
    // 只读视角唯一的按钮是列头排序（只改本地视图）
    expect(
      screen
        .queryAllByRole("button")
        .filter((button) => !button.dataset["testid"]?.startsWith("sort-")),
    ).toHaveLength(0);
    // 币名可点进对应交易页（SIGLA-1309，官方实测）；杠杆徽标保持不可点。
    expect(screen.getByRole("link", { name: /ETH/ }).getAttribute("href")).toBe("/en-US/trade/ETH");
    expect(screen.getByTestId("pos-leverage").closest("a, button")).toBeNull();
    // HL 无强平价：只读视角对齐官方印 N/A，不印「未加载」的 —
    expect(screen.getByTestId("pos-liq").textContent).toBe("N/A");
    expect(screen.queryByTestId("positions-close-all")).toBeNull();
    expect(screen.queryByTestId("pos-tpsl")).toBeNull();
    expect(screen.queryByTestId("pos-close")).toBeNull();
  });

  it("ForeignAccountScope 内隐私模式不遮：vault / 第三方地址的公开数据不是「我的钱」", async () => {
    mocks.market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "isolated",
      marginUsed: "95",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000002"),
      accountValue: "10000",
      totalMarginUsed: "95",
      withdrawable: "9905",
      positions: [mocks.position],
    });
    mocks.hideBalances = true;

    await renderSettled(
      <ForeignAccountScope>
        <ReadOnlyPositionsView {...injectedPositions()} sorting={defaultSorting()} />
      </ForeignAccountScope>,
    );

    expect(screen.getByTestId("pos-value").textContent).not.toContain(BALANCE_MASK);
    expect(screen.getByTestId("pos-margin").textContent).toContain("$95.00");
    expect(screen.getByTestId("pos-funding").textContent).not.toContain(BALANCE_MASK);
  });
});

describe("PositionsView 平仓弹窗 mid 口径（SIGLA-1224）", () => {
  function setupEthPosition() {
    mocks.market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    mocks.position = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "1900",
      leverage: 20,
      marginMode: "cross",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });
    return { position: mocks.position, market: mocks.market };
  }

  it("Limit Close 宿主传给弹窗的 mid 取盘口 mid（useMarketMid），不是 mark（mark 固定摆 1904.7）", async () => {
    const { position, market } = setupEthPosition();
    mocks.marketMid = "1910.2";
    mocks.active = { kind: "limit", target: { position, market } };

    await renderPositions();

    expect(mocks.capturedMid.limitClose).toBe("1910.2");
    // 主 DEX（market.perpDex === null）原样转发给 useMarketMid：只订主 DEX `allMids`，不臆造 dex 名字。
    expect(perpsRuntime?.sdk.activeKeys()).toContain("allMids");
    expect(perpsRuntime?.sdk.activeKeys().filter((key) => key.startsWith("allMids:"))).toEqual([]);
  });

  it("Market Close 宿主传给弹窗的 mid 取盘口 mid，不是 mark", async () => {
    const { position, market } = setupEthPosition();
    mocks.marketMid = "1910.2";
    mocks.active = { kind: "market", target: { position, market } };

    await renderPositions();

    expect(mocks.capturedMid.marketClose).toBe("1910.2");
  });

  it("Reverse 宿主传给弹窗的 mid 取盘口 mid，不是 mark", async () => {
    const { position, market } = setupEthPosition();
    mocks.marketMid = "1910.2";
    mocks.active = { kind: "reverse", target: { position, market } };

    await renderPositions();

    expect(mocks.capturedMid.reverse).toBe("1910.2");
  });

  it("mid 未到达（undefined）时宿主原样传 undefined，交弹窗自己置灰 Mid 键", async () => {
    const { position, market } = setupEthPosition();
    mocks.marketMid = undefined;
    mocks.active = { kind: "limit", target: { position, market } };

    await renderPositions();

    expect(mocks.capturedMid.limitClose).toBeUndefined();
  });

  // HIP-3（builder-deployed DEX）主 DEX 的 allMids 推送结构性不含这些币种——宿主必须把
  // `market.perpDex` 转发给 `useMarketMid` 第三参，让它走该 dex 专属订阅取到真实盘口 mid
  // （大佬 2026-10-10 裁决：不退回 mark，退回 mark 等于保留本票要修的穿价成交缺陷）。
  function setupHip3Position() {
    mocks.market = new PerpMarket({
      coin: "xyz:TSLA",
      assetIndex: 110_001,
      szDecimals: 3,
      maxLeverage: 10,
      onlyIsolated: true,
      isDelisted: false,
      perpDex: "xyz",
    });
    mocks.position = new Position({
      coin: "xyz:TSLA",
      signedSize: "0.032",
      entryPrice: "370",
      leverage: 10,
      marginMode: "isolated",
    });
    mocks.summary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [mocks.position],
    });
    return { position: mocks.position, market: mocks.market };
  }

  it("HIP-3 持仓的 Limit Close mid 走该 dex 专属订阅（market.perpDex 转发给 useMarketMid），不落回主 DEX 也不退回 mark", async () => {
    const { position, market } = setupHip3Position();
    mocks.dexMarketMid = "372.5";
    mocks.active = { kind: "limit", target: { position, market } };

    await renderPositions();

    expect(perpsRuntime?.sdk.activeKeys()).toContain("allMids:xyz");
    expect(mocks.capturedMid.limitClose).toBe("372.5");
  });

  it("HIP-3 持仓的 Market Close / Reverse 同样把 market.perpDex 转发给 useMarketMid", async () => {
    const { position, market } = setupHip3Position();
    mocks.dexMarketMid = "372.5";

    mocks.active = { kind: "market", target: { position, market } };
    await renderPositions();
    expect(mocks.capturedMid.marketClose).toBe("372.5");

    cleanup();
    mocks.active = { kind: "reverse", target: { position, market } };
    await renderPositions();
    expect(mocks.capturedMid.reverse).toBe("372.5");
  });

  it("HIP-3 该 dex 自己的 mid 也取不到（undefined）时原样传 undefined，不退回 mark", async () => {
    const { position, market } = setupHip3Position();
    mocks.dexMarketMid = undefined;
    mocks.active = { kind: "limit", target: { position, market } };

    await renderPositions();

    expect(perpsRuntime?.sdk.activeKeys()).toContain("allMids:xyz");
    expect(mocks.capturedMid.limitClose).toBeUndefined();
  });
});
