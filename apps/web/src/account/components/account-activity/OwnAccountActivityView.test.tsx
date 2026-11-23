// @vitest-environment jsdom
import type { ReactElement, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider } from "@sigla/account";
import {
  createTestTradingSigner,
  TEST_AGENT_ADDRESS,
  TestAccountProvider,
} from "@sigla/account/testing";
import { TestFundsProvider } from "@sigla/funds/testing";
import { lendingRuntimeSlot } from "@sigla/lending";
import { createTestLendingRuntime } from "@sigla/lending/testing";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  clearinghouseStateWireOf,
  createTestPerpsRuntime,
  hlRejectError,
  PerpMarket,
  Position,
  selectPerpMarket,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import {
  spotRuntimeSlot,
  type SpotBalance,
  type SpotBalanceFields,
  type SpotMarketFields,
  type SpotTokenMetadata,
} from "@sigla/spot";
import { createTestSpotRuntime, selectSpotMarket, type TestSpotRuntime } from "@sigla/spot/testing";

import {
  act,
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { OwnAccountActivityView } from "./OwnAccountActivityView";

/** 本次渲染的 perps / spot fake runtime 与 QueryClient：TWAP 子表订阅断言读它们（WS channel / REST query 是否在订）。 */
let spot: {
  runtime: TestSpotRuntime;
  perps: TestPerpsRuntime;
  queryClient: QueryClient;
} | null = null;

/**
 * Balances 的 Repay 装配走真 Lending hook（账户读 / 还款写动作 / 入口门）：经假 Lending runtime 读
 * （无头寸），不再替换 `@sigla/lending`；签名与门由下方 `@sigla/account` 替身给。
 * Spot 余额 / gas 余额 / TWAP 读同样走真 hook，跑在按本例摆设（`spotFixture`）建的 fake spot runtime 上；
 * perps 持仓 / 挂单 / TWAP / 账户摘要与跨 context 聚合读（`@sigla/portfolio`）同样走真 hook，跑在 fake perps runtime 上。
 */
function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // 账户读挂起不落地：Balances 本文件整个替身，Repay 装配只需真 hook 跑通，不在用例外触发重渲。
  const lending = createTestLendingRuntime({
    accountState: () => new Promise<never>(() => undefined),
  });
  const platform = createTestPlatformRuntime();
  const spotRuntime = createSpotRuntimeForTest();
  const perpsRuntime = createPerpsRuntimeForTest();
  spot = { runtime: spotRuntime, perps: perpsRuntime, queryClient };
  const wrap = (node: ReactElement) => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(lendingRuntimeSlot, lending),
          bindRuntime(platformRuntimeSlot, platform),
          bindRuntime(perpsRuntimeSlot, perpsRuntime),
          bindRuntime(spotRuntimeSlot, spotRuntime),
          bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
        ]}
      >
        <TestAccountProvider
          account={MASTER}
          agent={accountAgent}
          custody={masterWallet === null ? null : "local"}
          signer={TEST_SIGNER}
          platform={platform}
          accountMode={{ info: { userAbstraction: () => Promise.resolve("portfolioMargin") } }}
        >
          <TradingWriteIntentProvider renderExplainer={() => null}>
            {/* EVM Transfer 下拉估值的批量 EVM 侧余额（SIGLA-1293）走真 hook，跑在测试 funds runtime 上 */}
            <TestFundsProvider queryClient={queryClient}>{node}</TestFundsProvider>
          </TradingWriteIntentProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  return renderSettled(wrap, ui);
}

/**
 * fake spot / perps runtime 的读（元数据 / 余额 / 账户 / TWAP 帧）是已决 promise + 订阅后推帧（逐 coin 读按 rAF
 * 合帧）：渲染与重渲包在 async `act` 里并等一拍宏任务，让这些读在用例断言前落定，不在用例外触发「未包 act」的重渲。
 */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

async function renderSettled(wrap: (node: ReactElement) => ReactElement, ui: ReactElement) {
  let rendered: ReturnType<typeof renderWithI18n> | undefined;
  await act(async () => {
    rendered = renderWithI18n(wrap(ui));
  });
  await settle();
  const result = rendered!;
  return {
    ...result,
    rerender: async (next: ReactElement) => {
      await act(async () => {
        result.rerender(wrap(next));
      });
      await settle();
    },
  };
}

const MASTER = "0x00000000000000000000000000000000000000aa" as const;

/** Close All 的 SDK 写口（测试 signer 的 exchange 替身）：真 `useCloseAllPositionsAction` 经它批量下 reduce-only 单。 */
const exchangeOrder = vi.fn<(params: unknown) => Promise<unknown>>();
const presentCloseAllMock = vi.fn();
/** HL `order` 受理回包：逐腿 resting。 */
function restingResponse(count: number) {
  return {
    status: "ok",
    response: {
      type: "order",
      data: { statuses: Array.from({ length: count }, (_, i) => ({ resting: { oid: 900 + i } })) },
    },
  };
}

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const position = new Position({
  coin: "BTC",
  signedSize: "0.5",
  entryPrice: "100000",
  leverage: 20,
  marginMode: "isolated",
});
const ethPosition = new Position({
  coin: "ETH",
  signedSize: "2",
  entryPrice: "3000",
  leverage: 10,
  marginMode: "cross",
});

const HYPE_BALANCE: SpotBalanceFields = {
  coin: "HYPE",
  token: 150,
  total: "2.767416",
  hold: "0",
  entryNtl: "0",
};
const USDC_BALANCE: SpotBalanceFields = {
  coin: "USDC",
  token: 0,
  total: "10.239",
  hold: "0",
  entryNtl: "0",
};

function createBalances(): ReadonlyArray<SpotBalanceFields> {
  return [HYPE_BALANCE, USDC_BALANCE];
}

/** 与 `createBalances` 的两行同源；Send 的候选集与 wire 形状都由它决定。 */
const TOKEN_METADATA: Record<number, SpotTokenMetadata> = {
  150: {
    name: "HYPE",
    displayName: "HYPE",
    index: 150,
    szDecimals: 2,
    tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
    weiDecimals: 8,
    evmContract: null,
    isHyperEvmNative: true,
  },
  0: {
    name: "USDC",
    displayName: "USDC",
    index: 0,
    szDecimals: 8,
    tokenId: "0xeb62eee3685fc4c43992febcd9e75443",
    weiDecimals: 8,
    evmContract: null,
    isHyperEvmNative: false,
  },
};

let balances = createBalances();
/** spot 账户读一直不回（gas 余额 `loading`）。 */
let spotAccountPending = false;
/** 元数据里是否有 HyperEVM gas token（HYPE）；没有 ⇒ gas 余额 `unavailable`。 */
let gasTokenListed = true;
let activeTab = "positions";
let perpOpenOrders: ReadonlyArray<{ readonly coin: string }> = [];
let spotOpenOrders: ReadonlyArray<{ readonly coin: string }> = [];
let positions: ReadonlyArray<Position> = [position];
let perpTwapCount = 0;
let spotTwapCount = 0;
let masterWallet: { readonly address: string } | null = null;
/** 会话的 agent：有 = Ready；`null` = 未启用交易（门 NeedsEnableTrading）。 */
let accountAgent: typeof TEST_AGENT_ADDRESS | null = TEST_AGENT_ADDRESS;

/** 运行中 perp TWAP（`twapStates` DTO）。 */
function perpTwaps(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    twapId: index + 1,
    state: {
      coin: index % 2 === 0 ? "BTC" : "ETH",
      side: "buy" as const,
      sz: "1",
      executedSz: "0",
      executedNtl: "0",
      minutes: 30,
      randomize: false,
      reduceOnly: false,
      timestamp: 1_000 + index,
    },
  }));
}

/** perp 挂单 DTO（HL `frontendOpenOrders` 同形）；方向按下标交替。 */
function perpOpenOrderDto(coin: string, index: number) {
  return {
    oid: 500 + index,
    coin,
    side: index % 2 === 0 ? ("buy" as const) : ("sell" as const),
    limitPx: "100",
    sz: "1",
    origSz: "1",
    timestamp: 3_000 + index,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPx: "0",
    tif: "Gtc" as const,
    isPositionTpsl: false,
  };
}

/** spot 挂单 wire（HL `openOrders` 帧行）；方向按下标交替。 */
function spotOpenOrderWire(coin: string, index: number) {
  return {
    oid: 700 + index,
    coin,
    side: index % 2 === 0 ? "B" : "A",
    limitPx: "2.5",
    sz: "5",
    origSz: "5",
    timestamp: 4_000 + index,
    orderType: "Limit",
  };
}

function summaryOf(rows: ReadonlyArray<Position>): AccountSummary {
  return new AccountSummary({
    address: MASTER,
    accountValue: "100000",
    totalMarginUsed: "0",
    withdrawable: "100000",
    positions: rows,
  });
}

/** perps 摆设：市场 / mid（Close All 的市价参考）/ 全 DEX 持仓 / 摘要 / 挂单 / 运行中 TWAP 都按本例变量摆。 */
function createPerpsRuntimeForTest(): TestPerpsRuntime {
  const summary = summaryOf(positions);
  return createTestPerpsRuntime({
    markets: [market, ethMarket],
    mids: { BTC: "100000", ETH: "3000" },
    address: MASTER,
    clearinghouseStates: [["", clearinghouseStateWireOf(summary)]],
    accountSummary: summary,
    openOrders: perpOpenOrders.map(({ coin }, index) => perpOpenOrderDto(coin, index)),
    twapStates: perpTwaps(perpTwapCount),
  });
}

/** 运行中 spot TWAP 的 `twapStates` 帧（wire 形状：`[twapId, state]`，side `A` = sell）。 */
function spotTwapStatesFrame(count: number) {
  return {
    states: Array.from({ length: count }, (_, index) => [
      100 + index,
      {
        coin: "@1035",
        user: MASTER,
        side: "A",
        sz: "1",
        executedSz: "0",
        executedNtl: "0",
        minutes: 30,
        reduceOnly: false,
        randomize: false,
        timestamp: 2_000 + index,
      },
    ]),
  };
}

const SPOT_MARKETS: ReadonlyArray<SpotMarketFields> = [
  {
    name: "HYPE",
    tokenIdx: 150,
    assetIndex: 1035,
    wsCoin: "@1035",
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
    isCanonical: false,
    isStrict: true,
  },
  {
    name: "PURR",
    tokenIdx: 1,
    assetIndex: 0,
    wsCoin: "PURR/USDC",
    szDecimals: 0,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: "0xc1fb593aeffbeb02f85e0308e9956a90",
    isCanonical: true,
    isStrict: true,
  },
];

function createSpotRuntimeForTest(): TestSpotRuntime {
  return createTestSpotRuntime({
    // 喂**真元数据**：Send 的币种候选集从它装配，空元数据会让 `toCoreTokenSendCoinOptions` 恒返回空集，
    // 这条壳装配路径就永远走不到（Send 列的渲染由 `spot/BalancesView.test.tsx` 与 e2e 覆盖）。
    tokens: Object.values(TOKEN_METADATA).filter(
      (token) => gasTokenListed || !token.isHyperEvmNative,
    ),
    // 两个 spot 市场：挂单 / TWAP 行按 wsCoin join 出显示名，Market: Active 按当前现货市场（@1035）收窄。
    markets: SPOT_MARKETS,
    ...(spotAccountPending
      ? { info: { spotClearinghouseState: () => new Promise<never>(() => undefined) } }
      : { balances }),
    frames: [
      { method: "twapStates", params: { user: MASTER }, data: spotTwapStatesFrame(spotTwapCount) },
      {
        method: "openOrders",
        params: { user: MASTER },
        data: {
          user: MASTER,
          orders: spotOpenOrders.map(({ coin }, index) => spotOpenOrderWire(coin, index)),
        },
      },
    ],
  });
}
/** Balances 表收到的 Transfer 可用性（表本身被 stub，只看壳装配）。 */
const balancesTransferData = vi.hoisted(
  () => [] as Array<{ readonly isEnabled: boolean; readonly gasBalanceStatus: string }>,
);

// outcome 撤单 hook 走真实现（fake outcome runtime）：签名者要有账户地址才能取下单会话；
// 本文件不点撤单。Close All 走真批量写动作，写口落在 `exchange.order` 替身上。会话与写门由 `TestAccountProvider` + 真
// `TradingWriteIntentProvider` 推导（`accountAgent` 决定 Ready / NeedsEnableTrading）。
const TEST_SIGNER = createTestTradingSigner({
  accountAddress: MASTER,
  agentAddress: TEST_AGENT_ADDRESS,
  exchange: { order: exchangeOrder },
});

vi.mock("@sigla/uikit/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("./panel/useAccountActivityTab", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./panel/useAccountActivityTab")>()),
  useAccountActivityTab: () => ({ activeTab, selectTab: vi.fn() }),
}));
vi.mock("../position-actions/useCloseAllReceiptPresenter", () => ({
  useCloseAllReceiptPresenter: () => ({ present: presentCloseAllMock }),
}));
vi.mock("./positions/PositionsView", () => ({
  PositionsView: ({
    positions: visible,
    filteredEmpty,
    onCloseAll,
  }: {
    readonly positions: ReadonlyArray<{ readonly position: { readonly coin: string } }>;
    readonly filteredEmpty?: ReactNode;
    readonly onCloseAll: () => void;
  }) => (
    <div
      data-testid="positions-view"
      data-coins={visible.map(({ position: p }) => p.coin).join(",")}
    >
      {visible.length === 0 && (filteredEmpty ?? <div data-testid="positions-empty" />)}
      <button type="button" data-testid="positions-close-all" onClick={onCloseAll}>
        Close All
      </button>
    </div>
  ),
}));
vi.mock("./spot/BalancesView", () => ({
  BalancesView: ({
    transferData,
  }: {
    readonly transferData: { readonly isEnabled: boolean; readonly gasBalanceStatus: string };
  }) => {
    balancesTransferData.push(transferData);
    return <div />;
  },
}));
vi.mock("./spot/balanceVisibility", () => ({
  selectVisibleSpotBalances: ({ balances: rows }: { balances: ReadonlyArray<SpotBalance> }) =>
    rows.filter((balance) => balance.total.isGreaterThan(0)),
}));
vi.mock("./AccountActivityTables", () => ({
  AccountOpenOrdersView: ({
    rows,
    ordering,
    onOrderingChange,
  }: {
    readonly rows: ReadonlyArray<{ marketLabel: string }>;
    readonly ordering: { readonly column: string; readonly direction: "asc" | "desc" } | null;
    readonly onOrderingChange: (column: string) => void;
  }) => (
    <div>
      <button type="button" onClick={() => onOrderingChange("market")}>
        Market
      </button>
      <div data-testid="account-ordering">
        {ordering ? `${ordering.column}:${ordering.direction}` : "default"}
      </div>
      <div data-testid="account-order-rows">{rows.map((row) => row.marketLabel).join(",")}</div>
    </div>
  ),
  AccountTradeHistoryTable: () => <div data-testid="trade-history-view" />,
  AccountFundingHistoryTable: () => <div data-testid="funding-history-view" />,
  AccountOrderHistoryTable: () => <div data-testid="order-history-view" />,
}));
vi.mock("./panel/AccountActivityFilters", () => ({
  TypeFilter: ({ value, onChange }: { value: string; onChange: (value: "spot") => void }) => (
    <button
      type="button"
      aria-label={`Type: ${value === "all" ? "All" : value}`}
      onClick={() => onChange("spot")}
    />
  ),
  TwapTypeFilter: () => <div />,
  SideFilter: () => <div />,
  RoleFilter: () => <div />,
  MarketFilter: ({
    label,
    value,
    onChange,
    canSelectActive = true,
  }: {
    label: string;
    value: string;
    onChange: (value: "active") => void;
    canSelectActive?: boolean;
  }) => (
    <button
      type="button"
      aria-label={`${label}: ${value === "all" ? "All" : value}`}
      data-can-select-active={String(canSelectActive)}
      onClick={() => onChange("active")}
    />
  ),
}));
vi.mock("./history/TwapView", () => ({
  TwapView: ({
    projection,
    subTab,
    onSubTabChange,
  }: {
    readonly projection: {
      readonly active: { readonly visibleRows: ReadonlyArray<{ readonly baseLabel: string }> };
    };
    readonly subTab: string;
    readonly onSubTabChange: (subTab: "active" | "history" | "fills") => void;
  }) => (
    <div
      data-testid="twap-view"
      data-sub-tab={subTab}
      data-active-coins={projection.active.visibleRows.map((row) => row.baseLabel).join(",")}
    >
      <button type="button" onClick={() => onSubTabChange("active")}>
        Active
      </button>
      <button type="button" onClick={() => onSubTabChange("history")}>
        History
      </button>
      <button type="button" onClick={() => onSubTabChange("fills")}>
        Fill History
      </button>
    </div>
  ),
}));
vi.mock("./open-orders/CloseAllDialog", () => ({
  CloseAllDialog: ({
    open,
    items,
    filteredCoin,
    mode,
    onModeChange,
    onConfirm,
    onOpenChange,
  }: {
    readonly open: boolean;
    readonly items: ReadonlyArray<{ readonly position: { readonly coin: string } }>;
    readonly filteredCoin?: string;
    readonly mode: "market" | "limitAtMid";
    readonly onModeChange: (mode: "market" | "limitAtMid") => void;
    readonly onConfirm: (mode: "market" | "limitAtMid") => void;
    readonly onOpenChange: (open: boolean) => void;
  }) =>
    open ? (
      <div>
        <button
          type="button"
          data-testid="close-all-dialog-stub"
          data-items={items.map(({ position: p }) => p.coin).join(",")}
          data-filtered-coin={filteredCoin ?? ""}
          data-mode={mode}
          onClick={() => onConfirm(mode)}
        >
          Confirm Close All
        </button>
        <button
          type="button"
          data-testid="close-all-limit-stub"
          onClick={() => onModeChange("limitAtMid")}
        >
          Select Limit
        </button>
        <button
          type="button"
          data-testid="close-all-cancel-stub"
          onClick={() => onOpenChange(false)}
        >
          Cancel
        </button>
      </div>
    ) : null,
}));

beforeEach(() => {
  balances = createBalances();
  activeTab = "positions";
  positions = [position];
  perpOpenOrders = [];
  spotOpenOrders = [];
  perpTwapCount = 0;
  spotTwapCount = 0;
  masterWallet = null;
  spotAccountPending = false;
  gasTokenListed = true;
  spot = null;
  balancesTransferData.length = 0;
  accountAgent = TEST_AGENT_ADDRESS;
  exchangeOrder.mockReset();
  exchangeOrder.mockImplementation((params) =>
    Promise.resolve(restingResponse((params as { orders: unknown[] }).orders.length)),
  );
  presentCloseAllMock.mockReset();
  // 当前市场：永续 BTC / 现货 @1035（Market 选 Active 收窄的基准）。
  selectPerpMarket("BTC");
  selectSpotMarket("@1035");
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** Close All 提交到 SDK 的各腿（asset / 方向 / reduce-only），跨所有 `order` 调用。 */
function submittedLegs(): Array<{ a: number; b: boolean; r: boolean }> {
  return exchangeOrder.mock.calls.flatMap(([params]) =>
    (params as { orders: Array<{ a: number; b: boolean; r: boolean }> }).orders.map(
      ({ a, b, r }) => ({ a, b, r }),
    ),
  );
}

/** 点 Close All：入口写动作过门（异步）后才开弹窗。 */
async function openCloseAll(): Promise<void> {
  fireEvent.click(screen.getByTestId("positions-close-all"));
  await screen.findByTestId("close-all-dialog-stub");
}

describe("OwnAccountActivityView Close All 交易写意图门", () => {
  it("NeedsEnableTrading 时不打开 Close All dialog", async () => {
    // 未启用交易（无 agent）：真入口写动作的门判 NeedsEnableTrading
    accountAgent = null;
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    fireEvent.click(screen.getByTestId("positions-close-all"));

    await act(async () => undefined);
    expect(screen.queryByTestId("close-all-dialog-stub")).toBeNull();
    // 批量写动作压根没被触发
    expect(exchangeOrder).not.toHaveBeenCalled();
  });

  it("确认前 readiness 失效时关闭批量流程且不提交", async () => {
    const view = await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    await openCloseAll();
    // 会话失去 agent（readiness 失效）；批量写动作 run() 内的门重验随之拒绝
    accountAgent = null;
    await view.rerender(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    fireEvent.click(screen.getByTestId("close-all-dialog-stub"));

    // 门重验现在在写动作的 run() 里（ADR-0108），落在一个微任务后——断言随之改为等待，
    // 但断的还是同一件事：作废批量流程、零提交。
    await waitFor(() => {
      expect(screen.queryByTestId("close-all-dialog-stub")).toBeNull();
    });
    expect(exchangeOrder).not.toHaveBeenCalled();
  });

  it("Ready 时保留打开并确认 Close All 的原路径", async () => {
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    await openCloseAll();
    fireEvent.click(screen.getByTestId("close-all-dialog-stub"));

    // 一笔批量 reduce-only：BTC 多仓 ⇒ 卖出（主 DEX asset = 0）。
    await waitFor(() => expect(submittedLegs()).toEqual([{ a: 0, b: false, r: true }]));
  });

  it("受理回执交 presenter 呈现并关窗", async () => {
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    await openCloseAll();
    fireEvent.click(screen.getByTestId("close-all-dialog-stub"));

    await waitFor(() => {
      expect(screen.queryByTestId("close-all-dialog-stub")).toBeNull();
    });
    expect(presentCloseAllMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: "accepted" }),
    );
  });

  it("全拒回执交 presenter 呈现、留窗可重试（壳不自判状态）", async () => {
    exchangeOrder.mockRejectedValue(hlRejectError("x"));
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    await openCloseAll();
    fireEvent.click(screen.getByTestId("close-all-dialog-stub"));

    await waitFor(() => {
      expect(presentCloseAllMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: "rejected" }),
      );
    });
    expect(screen.getByTestId("close-all-dialog-stub")).toBeTruthy();
  });

  it("每次打开 Close All 时重置为 Market", async () => {
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    await openCloseAll();
    fireEvent.click(screen.getByTestId("close-all-limit-stub"));
    expect(screen.getByTestId("close-all-dialog-stub").getAttribute("data-mode")).toBe(
      "limitAtMid",
    );

    fireEvent.click(screen.getByTestId("close-all-cancel-stub"));
    await openCloseAll();

    expect(screen.getByTestId("close-all-dialog-stub").getAttribute("data-mode")).toBe("market");
  });
});

describe("OwnAccountActivityView Close All 吃 Market 筛选（SIGLA-352）", () => {
  it("未勾选过滤：弹窗与提交含全部币种仓位", async () => {
    positions = [position, ethPosition];
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    await openCloseAll();

    expect(screen.getByTestId("close-all-dialog-stub").getAttribute("data-items")).toBe("BTC,ETH");
    expect(screen.getByTestId("close-all-dialog-stub").getAttribute("data-filtered-coin")).toBe("");

    fireEvent.click(screen.getByTestId("close-all-dialog-stub"));

    // BTC 多 / ETH 多 ⇒ 两腿卖出 reduce-only（asset 0 / 1）。
    await waitFor(() =>
      expect(submittedLegs()).toEqual([
        { a: 0, b: false, r: true },
        { a: 1, b: false, r: true },
      ]),
    );
  });

  it("Market 选 Active：弹窗与提交只含当前市场仓位", async () => {
    positions = [position, ethPosition];
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    fireEvent.click(screen.getByRole("button", { name: "Market: All" }));
    await openCloseAll();

    expect(screen.getByTestId("close-all-dialog-stub").getAttribute("data-items")).toBe("BTC");
    expect(screen.getByTestId("close-all-dialog-stub").getAttribute("data-filtered-coin")).toBe(
      "BTC",
    );

    fireEvent.click(screen.getByTestId("close-all-dialog-stub"));

    await waitFor(() => expect(submittedLegs()).toEqual([{ a: 0, b: false, r: true }]));
  });

  it("筛到零行：给出「No records match your filters」+ Clear filters，清掉只恢复 Positions", async () => {
    positions = [ethPosition];
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    // 当前市场 BTC，仅有的仓位是 ETH：Active 筛完零行。
    fireEvent.click(screen.getByRole("button", { name: "Market: All" }));
    const filteredEmpty = screen.getByTestId("positions-filtered-empty");
    expect(filteredEmpty.textContent).toContain("No records match your filters");
    expect(screen.queryByTestId("positions-empty")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(screen.getByTestId("positions-view").getAttribute("data-coins")).toBe("ETH");
    expect(screen.getByRole("button", { name: "Market: All" })).toBeTruthy();
    expect(localStorage.getItem("sigla-account-activity-preferences-v1")).toContain(
      '"positions":{"side":"all","market":"all"',
    );
  });

  it("本来就没有仓位：筛选生效也仍是无仓位空态，不给清除入口", async () => {
    positions = [];
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    fireEvent.click(screen.getByRole("button", { name: "Market: All" }));

    expect(screen.getByTestId("positions-empty")).toBeTruthy();
    expect(screen.queryByTestId("positions-filtered-empty")).toBeNull();
  });

  it("Market 选 Active：Positions tab 徽标只数可见仓位", async () => {
    positions = [position, ethPosition];
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    expect(screen.getByRole("tab", { name: /^Positions \(2\)$/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Market: All" }));

    expect(screen.getByRole("tab", { name: /^Positions \(1\)$/ })).toBeTruthy();
  });
});

describe("OwnAccountActivityView Balances 数量标签", () => {
  it("显示非零余额数量", async () => {
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    expect(await screen.findByRole("tab", { name: /^Balances \(2\)$/ })).toBeTruthy();
  });

  it("没有非零余额时不显示数量标签", async () => {
    balances = [];
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    expect(screen.getByRole("tab", { name: "Balances" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Balances 0" })).toBeNull();
  });
});

describe("OwnAccountActivityView Balances 的 Transfer（HyperEVM gas 余额三态）", () => {
  const lastTransferData = () => balancesTransferData.at(-1);

  it("从未持有 HYPE（gas 余额就绪为 0）：Transfer 照常可点，gas 不足交给弹窗校验", async () => {
    activeTab = "balances";
    masterWallet = { address: MASTER };
    balances = [USDC_BALANCE];

    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    await waitFor(() =>
      expect(lastTransferData()).toMatchObject({ isEnabled: true, gasBalanceStatus: "ready" }),
    );
  });

  it.each([
    // 账户帧一直不到 ⇒ loading；元数据里没有 gas token ⇒ unavailable。
    [
      "loading",
      () => {
        spotAccountPending = true;
      },
    ],
    [
      "unavailable",
      () => {
        gasTokenListed = false;
      },
    ],
  ] as const)(
    "gas 余额 %s：三态原样交给 Balances（加载中不折成不可用），门只看 master wallet / 开关",
    async (status, arrange) => {
      activeTab = "balances";
      masterWallet = { address: MASTER };
      arrange();

      await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

      await waitFor(() =>
        expect(lastTransferData()).toMatchObject({ isEnabled: true, gasBalanceStatus: status }),
      );
    },
  );
});

describe("OwnAccountActivityView Open Orders 数量标签", () => {
  it("点击表头切换方向并在重新挂载后恢复排序", async () => {
    activeTab = "orders";
    perpOpenOrders = [{ coin: "ETH" }, { coin: "BTC" }];
    const first = await render(
      <OwnAccountActivityView address={MASTER} kind="perp" host="trade" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Market" }));
    expect(screen.getByTestId("account-order-rows").textContent).toBe("BTC-USDC,ETH-USDC");
    expect(screen.getByTestId("account-ordering").textContent).toBe("market:asc");

    fireEvent.click(screen.getByRole("button", { name: "Market" }));
    expect(screen.getByTestId("account-order-rows").textContent).toBe("ETH-USDC,BTC-USDC");
    expect(screen.getByTestId("account-ordering").textContent).toBe("market:desc");
    first.unmount();

    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    expect(screen.getByTestId("account-order-rows").textContent).toBe("ETH-USDC,BTC-USDC");
    expect(screen.getByTestId("account-ordering").textContent).toBe("market:desc");
  });

  it("跨 context Open Orders 在任意 Trade route 使用同一份 count 与 rows", async () => {
    activeTab = "orders";
    spotOpenOrders = [{ coin: "@1035" }, { coin: "@1035" }, { coin: "PURR/USDC" }];
    perpOpenOrders = [{ coin: "BTC" }, { coin: "@1035" }];

    const spotView = await render(
      <OwnAccountActivityView address={MASTER} kind="spot" host="trade" />,
    );

    expect(screen.getByRole("tab", { name: /^Open Orders \(4\)$/ })).toBeTruthy();
    expect(screen.getByTestId("account-order-rows").textContent).toBe(
      "BTC-USDC,HYPE/USDC,HYPE/USDC,PURR/USDC",
    );

    spotView.unmount();

    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    expect(screen.getByRole("tab", { name: /^Open Orders \(4\)$/ })).toBeTruthy();
    expect(screen.getByTestId("account-order-rows").textContent).toBe(
      "BTC-USDC,HYPE/USDC,HYPE/USDC,PURR/USDC",
    );
  });

  // Cancel All 已挪进 Open Orders 表末列表头（稿），吃的就是 `AccountOpenOrdersView` 的 rows，
  // 故 rows 收窄即 Cancel All 收窄；注入位置由 AccountActivityTables.test 覆盖。
  it("Market: Active 让 count 与 rows（即 Cancel All 的撤单集）一起收窄", async () => {
    activeTab = "orders";
    perpOpenOrders = [{ coin: "BTC" }, { coin: "ETH" }];

    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    fireEvent.click(screen.getByRole("button", { name: "Market: All" }));

    expect(screen.getByRole("tab", { name: /^Open Orders \(1\)$/ })).toBeTruthy();
    expect(screen.getByTestId("account-order-rows").textContent).toBe("BTC-USDC");
  });

  it("Type: Spot 过滤真实 Spot rows 并写入持久化 contract", async () => {
    activeTab = "orders";
    perpOpenOrders = [{ coin: "BTC" }];
    spotOpenOrders = [{ coin: "@1035" }];
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    fireEvent.click(screen.getByRole("button", { name: "Type: All" }));

    expect(screen.getByTestId("account-order-rows").textContent).toBe("HYPE/USDC");
    expect(localStorage.getItem("sigla-account-activity-preferences-v1")).toContain(
      '"type":"spot"',
    );
  });
});

describe("OwnAccountActivityView 统一账户页签", () => {
  it.each(["perp", "spot", "outcome"] as const)(
    "%s surface 显示 9 页签且 Outcomes 无徽标",
    async (kind) => {
      await render(<OwnAccountActivityView address={MASTER} kind={kind} host="trade" />);
      const tabs = screen.getAllByRole("tab");
      expect(tabs).toHaveLength(9);
      expect(tabs[2]?.textContent).toBe("Outcomes");
    },
  );

  it.each([
    ["positions", "positions-view"],
    ["funding", "funding-history-view"],
  ] as const)("spot surface 显示并渲染 %s", async (tab, viewTestId) => {
    activeTab = tab;

    await render(<OwnAccountActivityView address={MASTER} kind="spot" host="trade" />);

    expect(
      screen.getByRole("tab", { name: tab === "positions" ? /^Positions/ : "Funding History" }),
    ).toBeTruthy();
    expect(screen.getByTestId(viewTestId)).toBeTruthy();
  });

  it.each(["spot", "perp"] as const)("%s surface 的 TWAP count 合并 spot 与 perp", async (kind) => {
    activeTab = "twap";
    perpTwapCount = 2;
    spotTwapCount = 3;

    await render(<OwnAccountActivityView address={MASTER} kind={kind} host="trade" />);

    expect(await screen.findByRole("tab", { name: /^TWAP \(5\)$/ })).toBeTruthy();
    expect(screen.getByTestId("twap-view")).toBeTruthy();
  });

  it("从永续页切到现货页：Positions 不提供 Active，存着的 active 就地按 All 生效", async () => {
    activeTab = "positions";
    positions = [position, ethPosition];
    const view = await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    fireEvent.click(screen.getByRole("button", { name: "Market: All" }));
    expect(screen.getByTestId("positions-view").getAttribute("data-coins")).toBe("BTC");

    await view.rerender(<OwnAccountActivityView address={MASTER} kind="spot" host="trade" />);

    expect(screen.getByTestId("positions-view").getAttribute("data-coins")).toBe("BTC,ETH");
    expect(
      screen.getByRole("button", { name: "Market: All" }).getAttribute("data-can-select-active"),
    ).toBe("false");
  });

  it("从永续页切到 outcome 页：TWAP 不提供 Active，存着的 active 就地按 All 生效", async () => {
    activeTab = "twap";
    perpTwapCount = 2;
    const view = await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    fireEvent.click(screen.getByRole("button", { name: "Market: All" }));
    expect(screen.getByTestId("twap-view").getAttribute("data-active-coins")).toBe("BTC");

    await view.rerender(<OwnAccountActivityView address={MASTER} kind="outcome" host="trade" />);

    expect(screen.getByTestId("twap-view").getAttribute("data-active-coins")).toBe("BTC,ETH");
  });

  it("现货页 TWAP 提供 Active：收窄到当前现货市场", async () => {
    activeTab = "twap";
    perpTwapCount = 2;
    spotTwapCount = 1;
    await render(<OwnAccountActivityView address={MASTER} kind="spot" host="trade" />);
    await screen.findByRole("tab", { name: /^TWAP \(3\)$/ });

    fireEvent.click(screen.getByRole("button", { name: "Market: All" }));

    expect(screen.getByTestId("twap-view").getAttribute("data-active-coins")).toBe("HYPE");
  });
});

describe("OwnAccountActivityView TWAP 子表按需订阅", () => {
  /**
   * 各子表读（REST 快照 + WS 增量，perp 与 spot 两侧）此刻订着的地址。两侧都跑真 hook：
   * REST = 该地址的 query 有观察者，WS = 各自 fake SDK 上该地址的 channel 在订。
   */
  const sideSubscribed = (
    side: "perps" | "spot",
    table: "History" | "Fills",
  ): Array<string | undefined> => {
    if (spot === null) throw new Error("未渲染");
    const restKey = table === "History" ? "twapHistory" : "twapSliceFills";
    const channel = table === "History" ? "userTwapHistory" : "userTwapSliceFills";
    const sdk = side === "perps" ? spot.perps.sdk : spot.runtime.sdk;
    // 同前缀可能有多条 query（key 后缀不同）：任一有观察者即算在订。
    const restActive = spot.queryClient
      .getQueryCache()
      .findAll({ queryKey: [side, restKey, MASTER] })
      .some((query) => query.getObserversCount() > 0);
    const streamActive = sdk.activeKeys().includes(`${channel}:${MASTER}`);
    return [restActive ? MASTER : undefined, streamActive ? MASTER : undefined];
  };
  const subscribed = (table: "History" | "Fills") => [
    ...sideSubscribed("perps", table),
    ...sideSubscribed("spot", table),
  ];
  const NONE = [undefined, undefined, undefined, undefined];
  const ALL = [MASTER, MASTER, MASTER, MASTER];

  it("停在 Active 子表：History / Fill History 的 REST 与 WS 都不订，运行中照订", async () => {
    activeTab = "twap";
    perpTwapCount = 1;

    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    expect(screen.getByTestId("twap-view").getAttribute("data-sub-tab")).toBe("active");
    expect(await screen.findByRole("tab", { name: /^TWAP \(1\)$/ })).toBeTruthy();
    expect(subscribed("History")).toEqual(NONE);
    expect(subscribed("Fills")).toEqual(NONE);
  });

  it("切到 History 只订 History；再切到 Fill History 换订 Fill History、History 退订", async () => {
    activeTab = "twap";
    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    fireEvent.click(screen.getByRole("button", { name: "History" }));
    await waitFor(() => expect(subscribed("History")).toEqual(ALL));
    expect(subscribed("Fills")).toEqual(NONE);

    fireEvent.click(screen.getByRole("button", { name: "Fill History" }));
    // WS 退订经 transport 异步释放：等它落定。
    await waitFor(() => expect(subscribed("History")).toEqual(NONE));
    expect(subscribed("Fills")).toEqual(ALL);
  });

  it("不在 TWAP tab：子表停在哪张都不订", async () => {
    activeTab = "twap";
    const view = await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    await waitFor(() => expect(subscribed("History")).toEqual(ALL));

    activeTab = "positions";
    await view.rerender(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);

    await waitFor(() => expect(subscribed("History")).toEqual(NONE));
    expect(subscribed("Fills")).toEqual(NONE);
  });
});

describe("OwnAccountActivityView 注入地址", () => {
  it("取数与按地址订阅的子表都用调用方注入的地址", async () => {
    activeTab = "twap";

    await render(<OwnAccountActivityView address={MASTER} kind="perp" host="trade" />);
    fireEvent.click(screen.getByRole("button", { name: "History" }));

    // 两侧 fake SDK 上所有按地址订阅的 channel 都挂在注入地址上（会话里没有别的地址可用）。
    await waitFor(() =>
      expect(spot?.perps.sdk.activeKeys()).toContain(`userTwapHistory:${MASTER}`),
    );
    const addressed = [
      ...(spot?.perps.sdk.activeKeys() ?? []),
      ...(spot?.runtime.sdk.activeKeys() ?? []),
    ].flatMap((key) => key.match(/0x[0-9a-fA-F]{40}/g) ?? []);
    expect(addressed.length).toBeGreaterThan(0);
    expect(new Set(addressed.map((address) => address.toLowerCase()))).toEqual(new Set([MASTER]));
    expect(screen.getByTestId("twap-view")).toBeTruthy();
  });
});
