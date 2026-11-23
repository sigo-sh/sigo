// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LendingRuntimeProvider, type LendingRuntimeDeps } from "@sigla/lending";
import { type PerpsDexPositions } from "@sigla/perps";
import { AccountSummary, Position } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND, safeBN } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { RawNonFundingLedgerResponse } from "../../infrastructure/PortfolioInfoRepository";
import type { PortfolioRuntimeDeps } from "../providers/portfolioRuntime";
import { PortfolioRuntimeProvider } from "../providers/PortfolioRuntimeProvider";
import { usePortfolioActivity } from "./usePortfolioActivity";

const dustFill = {
  key: '["0xhash",1,1,0,"ETH","1600","0.0000302","buy"]',
  tid: 1,
  timestamp: 0,
  coin: "ETH",
  directionLabel: "Buy",
  isBuy: true,
  price: safeBN("1600"),
  size: safeBN("0.0000302"),
  tradeValue: safeBN("0.04832"),
  fee: safeBN("0.181849"),
  builderFee: safeBN("0.09571"),
  totalFee: safeBN("0.181849"),
  netClosedPnl: safeBN("0.474442"),
};

const dustSafeMarket = {
  coin: "ETH",
  displayName: "ETH-USDC",
  formatOfficialPriceFormatted: vi.fn((value: { toFormat: () => string }) => value.toFormat()),
  formatSizeFormatted: vi.fn((value: { toFixed: (decimalPlaces: number) => string }) =>
    value.toFixed(4),
  ),
};

const emptyQueryState = {
  data: [],
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
};

const activityHolder = vi.hoisted(() => ({
  fundingHistory: [] as readonly unknown[],
  openOrders: [] as readonly unknown[],
  orderHistory: [] as readonly unknown[],
}));

/** 三张历史表各自的 query 状态注入点（SIGLA-519）：`hasData` 对应 `query.data !== undefined`。 */
const historyStateHolder = vi.hoisted(() => ({
  orders: { hasData: true, isError: false, refetch: vi.fn(async () => undefined as unknown) },
  trades: { hasData: true, isError: false, refetch: vi.fn(async () => undefined as unknown) },
  funding: { hasData: true, isError: false, refetch: vi.fn(async () => undefined as unknown) },
}));

/** perp markets 是三张表共同的联表输入，故它的读状态也要能注入。 */
const marketsStateHolder = vi.hoisted(() => ({
  isLoading: false,
  isError: false,
  isReady: true,
  refetch: vi.fn(async () => undefined as unknown),
}));

/** 全 DEX 持仓读 + 持仓 coin 的 markPx 注入点（SIGLA-910）。 */
const positionsHolder = vi.hoisted(() => ({
  dexes: [] as ReadonlyArray<unknown>,
  markPx: new Map<string, string>(),
  extraMarkets: [] as ReadonlyArray<unknown>,
}));

vi.mock("@sigla/perps", () => {
  return {
    usePerpsDexPositions: () => ({ data: positionsHolder.dexes, isLoading: false }),
    useMarkPrices: () => positionsHolder.markPx,
    useFundingHistory: () => ({
      ...emptyQueryState,
      data: historyStateHolder.funding.hasData ? activityHolder.fundingHistory : undefined,
      isError: historyStateHolder.funding.isError,
      refetch: historyStateHolder.funding.refetch,
    }),
    useOpenOrders: () => ({ ...emptyQueryState, data: activityHolder.openOrders }),
    useOrderHistory: () => ({
      ...emptyQueryState,
      data: historyStateHolder.orders.hasData ? activityHolder.orderHistory : undefined,
      isError: historyStateHolder.orders.isError,
      refetch: historyStateHolder.orders.refetch,
    }),
    useAllPerpMarkets: () => ({
      markets: marketsStateHolder.isReady ? [dustSafeMarket, ...positionsHolder.extraMarkets] : [],
      isLoading: marketsStateHolder.isLoading,
      isError: marketsStateHolder.isError,
      isReady: marketsStateHolder.isReady,
      refetch: marketsStateHolder.refetch,
    }),
    useTwapStates: () => emptyQueryState,
    useUserFills: () => ({
      ...emptyQueryState,
      data: historyStateHolder.trades.hasData ? [dustFill] : undefined,
      isError: historyStateHolder.trades.isError,
      refetch: historyStateHolder.trades.refetch,
    }),
  };
});

const spotTokenNames = new Map<number, { readonly name: string; readonly displayName: string }>([
  [0, { name: "USDC", displayName: "USDC" }],
  [360, { name: "USDH", displayName: "USDH" }],
  // testnet 1204 TZERO → USDT（ADR-0167）：只带名字的 ledger / 利息字段按 L1 名查显示名。
  [1204, { name: "TZERO", displayName: "USDT" }],
]);

const spotStateHolder = vi.hoisted(() => ({ isLoading: false, isError: false }));

// PNL 留空装配（账户模式 / dex 保证金 / borrow-lend）另有专项覆盖；本文件只关心余额行投影。
vi.mock("./useSpotPnlBlankContext", () => ({
  useSpotPnlBlankContext: () => ({
    unifiedBalance: false,
    portfolioMargin: false,
    dexCollateralTokens: new Set(),
    borrowLendTokens: new Set(),
  }),
}));

vi.mock("@sigla/spot", () => ({
  USDC_SPOT_TOKEN: 0,
  useSpotBalanceList: () => ({
    balances: [],
    isLoading: spotStateHolder.isLoading,
    isError: spotStateHolder.isError,
  }),
  useSpotBalanceMarkPx: () => () => null,
  useSpotAssetCtxsFreshness: () => "fresh",
  useSpotTokenDirectory: () => ({
    tokenFor: (index: number) => spotTokenNames.get(index),
    displayNameOf: (name: string) =>
      [...spotTokenNames.values()].find((token) => token.name === name)?.displayName ?? name,
  }),
  useRefreshSpotAccount: () => vi.fn(),
}));

const transferHistoryHolder = vi.hoisted(() => ({
  current: [] as RawNonFundingLedgerResponse,
}));

const interestHolder = vi.hoisted(() => ({
  current: [] as ReadonlyArray<{
    time: number;
    token: string;
    borrow: string;
    supply: string;
  }>,
}));

const portfolioRuntimeDeps = {
  infoClient: {
    portfolio: vi.fn(),
    userNonFundingLedgerUpdates: vi.fn(() => Promise.resolve(transferHistoryHolder.current)),
  },
} satisfies PortfolioRuntimeDeps;

// Interest 读模型归 lending：走真实 lending runtime，只替换 HL info client。
// 续页第二次请求只回重叠行 ⇒ 读模型停页。
const lendingRuntimeDeps = {
  infoClient: {
    userBorrowLendInterest: vi.fn(() => Promise.resolve(interestHolder.current)),
  },
} as unknown as LendingRuntimeDeps;

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return function Wrapper({ children }: { readonly children: ReactNode }) {
    return (
      <RuntimeRegistryProvider
        create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
      >
        <PortfolioRuntimeProvider deps={portfolioRuntimeDeps}>
          <LendingRuntimeProvider deps={lendingRuntimeDeps}>
            <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
          </LendingRuntimeProvider>
        </PortfolioRuntimeProvider>
      </RuntimeRegistryProvider>
    );
  };
}

describe("usePortfolioActivity", () => {
  beforeEach(() => {
    activityHolder.fundingHistory = [];
    activityHolder.openOrders = [];
    activityHolder.orderHistory = [];
    interestHolder.current = [];
    transferHistoryHolder.current = [];
    for (const table of [
      historyStateHolder.orders,
      historyStateHolder.trades,
      historyStateHolder.funding,
    ]) {
      table.hasData = true;
      table.isError = false;
      table.refetch.mockClear();
    }
    marketsStateHolder.isLoading = false;
    marketsStateHolder.isError = false;
    marketsStateHolder.isReady = true;
    marketsStateHolder.refetch.mockClear();
    spotStateHolder.isLoading = false;
    spotStateHolder.isError = false;
    positionsHolder.dexes = [];
    positionsHolder.markPx = new Map();
    positionsHolder.extraMarkets = [];
  });

  it("余额行带自己的读状态（SIGLA-1060）：空行分得清加载中 / 读失败 / 确实为空，不靠 rows.length 反推", () => {
    const render = () =>
      renderHook(
        () =>
          usePortfolioActivity(
            "0x0000000000000000000000000000000000000001",
            ACTIVE_MARKET_DATA_DEMAND,
            "en-US",
          ),
        { wrapper: createWrapper() },
      ).result.current;

    spotStateHolder.isLoading = true;
    expect(render().balancesStatus).toBe("loading");

    spotStateHolder.isLoading = false;
    spotStateHolder.isError = true;
    expect(render().balancesStatus).toBe("error");

    spotStateHolder.isError = false;
    const ready = render();
    expect(ready.balancesStatus).toBe("ready");
    expect(ready.activity.balances).toEqual([]);
  });

  it("展示 sub-lot 成交 size 时走不抛错的展示格式化", () => {
    const { result } = renderHook(
      () =>
        usePortfolioActivity(
          "0x0000000000000000000000000000000000000001",
          ACTIVE_MARKET_DATA_DEMAND,
          "en-US",
        ),
      { wrapper: createWrapper() },
    );

    expect(result.current.activity.tradeHistory[0]?.size).toBe("0.0000 ETH");
    expect(result.current.activity.tradeHistory[0]).toMatchObject({
      id: `perps-${dustFill.key}`,
      fee: "0.1818 USDC",
      closedPnl: "0.4744 USDC",
    });
    expect(dustSafeMarket.formatSizeFormatted).toHaveBeenCalledWith(dustFill.size);
  });

  it("Funding History 保留 payment 四位精度并按 szDecimals 补齐 size", () => {
    activityHolder.fundingHistory = [
      {
        key: "0-ETH",
        time: 0,
        coin: "ETH",
        absSize: safeBN("0.5"),
        positionSide: "Long",
        payment: safeBN("-0.0119"),
        ratePercent: safeBN("0.0024"),
      },
    ];

    const { result } = renderHook(
      () =>
        usePortfolioActivity(
          "0x0000000000000000000000000000000000000001",
          ACTIVE_MARKET_DATA_DEMAND,
          "en-US",
        ),
      { wrapper: createWrapper() },
    );

    expect(result.current.activity.fundingHistory[0]).toMatchObject({
      size: "0.5000 ETH",
      payment: "-0.0119 USDC",
    });
  });

  it("把 interest / transfers 投影成已格式化展示行（与其余 tab 同口径）", async () => {
    interestHolder.current = [
      { time: 0, token: "USDC", borrow: "0.0000018", supply: "0" },
      { time: 1, token: "USDC", borrow: "0", supply: "0.00000179" },
    ];
    const depositUpdate = {
      time: 0,
      hash: "0xhash",
      delta: { type: "deposit", usdc: "5000" },
    } as const;
    transferHistoryHolder.current = [depositUpdate];

    const { result } = renderHook(
      () =>
        usePortfolioActivity(
          "0x0000000000000000000000000000000000000001",
          ACTIVE_MARKET_DATA_DEMAND,
          "en-US",
        ),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.activity.interest).toHaveLength(2));

    const interest = result.current.activity.interest[0]!;
    expect(interest.token).toBe("USDC");
    expect(interest.paid).toBe("--"); // 0 → 破折号
    expect(interest.earned).toBe("0.00000179"); // formatTokenSigned 保留 8 位
    expect(interest.earnedTone).toBe("up");
    expect(interest.earnedValue).toBe("+0.00000179"); // mobile 卡：带符号、无单位
    // 新→旧；Paid = −borrow（同官方与 Earn Interest tab）
    const paidRow = result.current.activity.interest[1]!;
    expect(paidRow.paid).toBe("-0.00000180");
    expect(paidRow.paidTone).toBe("down");
    expect(paidRow.earned).toBe("--");

    const transfer = result.current.activity.transfers[0]!;
    expect(transfer.status).toBe("Completed");
    expect(transfer.statusTone).toBe("up");
    expect(transfer.action).toBe("deposit");
    // SIGLA-1286：原生数量 + 资产，不折美元。
    expect(transfer.valueChange).toBe("+5,000 USDC");
    expect(transfer.valueChangeTone).toBe("up");
    expect(transfer.fee).toBe("Free");
    // SIGLA-832：mobile 卡的 explorer 外链与无单位读数
    expect(transfer.hash).toBe("0xhash");
    expect(transfer.hasExplorerLink).toBe(true);
    expect(transfer.valueChangeValue).toBe("+5,000");
    expect(transfer.valueChangeAsset).toBe("USDC");
    expect(transfer.feeValue).toBeNull(); // deposit 不携带费用字段 ≠ 免费
    expect(transfer.feeAsset).toBe("USDC");
  });

  it("transfer 行：带费用的 delta 发布无单位费用与费用资产，全 0 hash 不可链 explorer", async () => {
    const sendUpdate = {
      time: 0,
      hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
      delta: {
        type: "send",
        user: "0x0000000000000000000000000000000000000001",
        destination: "0x00000000000000000000000000000000000000bb",
        sourceDex: "",
        destinationDex: "",
        token: "HYPE",
        amount: "2",
        usdcValue: "80",
        fee: "0.05",
        feeToken: "HYPE",
      },
    } as const;
    transferHistoryHolder.current = [sendUpdate];

    const { result } = renderHook(
      () =>
        usePortfolioActivity(
          "0x0000000000000000000000000000000000000001",
          ACTIVE_MARKET_DATA_DEMAND,
          "en-US",
        ),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.activity.transfers).toHaveLength(1));
    const transfer = result.current.activity.transfers[0]!;
    expect(transfer.hasExplorerLink).toBe(false);
    // SIGLA-1286：原生 HYPE 数量（2），不再折算 usdcValue。
    expect(transfer.valueChangeValue).toBe("-2");
    expect(transfer.valueChangeAsset).toBe("HYPE");
    expect(transfer.feeValue).toBe("0.05");
    expect(transfer.feeAsset).toBe("HYPE");
  });

  it("ledger feeToken 与利息 token 只带 L1 名：展示按 Spot Token Display Name 改名（ADR-0167）", async () => {
    interestHolder.current = [{ time: 0, token: "TZERO", borrow: "0", supply: "0.5" }];
    transferHistoryHolder.current = [
      {
        time: 0,
        hash: "0xhash",
        delta: {
          type: "spotTransfer",
          token: "TZERO",
          amount: "10",
          usdcValue: "10",
          user: "0x0000000000000000000000000000000000000001",
          destination: "0x00000000000000000000000000000000000000bb",
          fee: "0.1",
          nativeTokenFee: "0",
          nonce: null,
          feeToken: "TZERO",
        },
      },
    ] as unknown as RawNonFundingLedgerResponse;

    const { result } = renderHook(
      () =>
        usePortfolioActivity(
          "0x0000000000000000000000000000000000000001",
          ACTIVE_MARKET_DATA_DEMAND,
          "en-US",
        ),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.activity.transfers).toHaveLength(1));
    const transfer = result.current.activity.transfers[0]!;
    expect(transfer.feeAsset).toBe("USDT");
    expect(transfer.fee).toBe("0.1 USDT");
    await waitFor(() => expect(result.current.activity.interest).toHaveLength(1));
    expect(result.current.activity.interest[0]!.token).toBe("USDT");
  });

  it("整仓 TP/SL 在 Open Orders 与 Order History 投影为 Close Position 和占位价值", () => {
    const wholePositionTpsl = {
      oid: 58043276289,
      timestamp: 1_770_000_000_000,
      statusTimestamp: 1_770_000_000_000,
      status: "open",
      statusLabel: "Open",
      coin: "ETH",
      orderType: "Take Profit Market",
      directionLabel: "Close Long",
      isBuy: false,
      size: safeBN(0),
      originalSize: safeBN(0),
      filledSize: safeBN(0),
      closesEntirePosition: true,
      orderValue: undefined,
      limitPrice: safeBN(2300),
      triggerPrice: safeBN(2500),
      isTrigger: true,
      hasLimitPrice: false,
      // `Order.executionPrice` 是挂单展示价格的 published language（SIGLA-493）：
      // 触发市价单发布 market 变体，本替身必须跟上，否则投影读到 undefined。
      executionPrice: { kind: "market" } as const,
      triggerCondition: "Price above 2500",
      isPositionTpsl: true,
      attachedTpslLegs: [],
      reduceOnly: true,
    };
    activityHolder.openOrders = [wholePositionTpsl];
    activityHolder.orderHistory = [wholePositionTpsl];

    const { result } = renderHook(
      () =>
        usePortfolioActivity(
          "0x0000000000000000000000000000000000000001",
          ACTIVE_MARKET_DATA_DEMAND,
          "en-US",
        ),
      { wrapper: createWrapper() },
    );

    expect(result.current.activity.openOrders[0]).toMatchObject({
      size: "Close Position",
      orderValue: "--",
      price: "Market",
    });
    // Order History 的整仓 TP/SL Size 以官方现行 `--` 为准（SIGLA-1244）；Open Orders 仍是 Close Position。
    expect(result.current.activity.orderHistory[0]).toMatchObject({
      size: "--",
      orderValue: "--",
    });
  });

  it("Order History 按历史快照投影 Filled、TP Market、Rejected 与 Canceled 行", () => {
    const baseOrder = {
      oid: 57966575932,
      timestamp: 1_770_000_000_000,
      statusTimestamp: 1_770_000_000_000,
      status: "open",
      statusLabel: "Open",
      coin: "ETH",
      orderType: "Limit",
      directionLabel: "Long",
      isBuy: true,
      size: safeBN("0.5"),
      originalSize: safeBN("0.5"),
      filledSize: safeBN(0),
      closesEntirePosition: false,
      orderValue: safeBN("1028.1"),
      limitPrice: safeBN("2056.2"),
      triggerPrice: safeBN(0),
      isTrigger: false,
      hasLimitPrice: true,
      // 同上：`executionPrice` 是 published language，Order Value 三态按它判触发市价单（SIGLA-1118）。
      executionPrice: { kind: "limit", value: safeBN("2056.2") } as const,
      triggerCondition: "N/A",
      isPositionTpsl: false,
      attachedTpslLegs: [],
      reduceOnly: false,
    };
    activityHolder.orderHistory = [
      {
        ...baseOrder,
        status: "filled",
        statusLabel: "Filled",
        size: safeBN(0),
        filledSize: safeBN("0.5"),
        orderValue: safeBN(0),
      },
      baseOrder,
      {
        ...baseOrder,
        oid: 2,
        orderType: "Take Profit Market",
        directionLabel: "Close Long",
        status: "open",
        statusLabel: "Open",
        size: safeBN("0.1"),
        filledSize: safeBN(0),
        // 真实 `Order.orderValue` 对触发市价单返回 undefined（limitPx 只是滑点保护价）。
        orderValue: undefined,
        limitPrice: safeBN("2300"),
        triggerPrice: safeBN("2400"),
        isTrigger: true,
        hasLimitPrice: false,
        executionPrice: { kind: "market" } as const,
        triggerCondition: "Price above 2400",
        isPositionTpsl: true,
        reduceOnly: true,
      },
      {
        ...baseOrder,
        oid: 3,
        status: "perpMarginRejected",
        statusLabel: "Insufficient Margin",
      },
      {
        ...baseOrder,
        oid: 4,
        status: "reduceOnlyCanceled",
        statusLabel: "Reduce-Only Canceled",
        attachedTpslLegs: [{ kind: "takeProfit" }],
        reduceOnly: true,
      },
    ];

    const { result } = renderHook(
      () =>
        usePortfolioActivity(
          "0x0000000000000000000000000000000000000001",
          ACTIVE_MARKET_DATA_DEMAND,
          "en-US",
        ),
      { wrapper: createWrapper() },
    );

    expect(result.current.activity.orderHistory).toEqual([
      expect.objectContaining({
        size: "--",
        filledSize: "0.5000 ETH",
        orderValue: "--",
        price: "2,056.2",
        reduceOnly: "No",
        triggerCondition: "N/A",
        tpsl: "--",
        status: "Filled",
        rawStatus: "filled",
      }),
      expect.objectContaining({
        size: "0.5000 ETH",
        filledSize: "--",
        orderValue: "1,028.10 USDC",
        price: "2,056.2",
        status: "Open",
        orderId: "57966575932",
      }),
      expect.objectContaining({
        orderValue: "Market",
        price: "Market",
        reduceOnly: "Yes",
        triggerCondition: "Price above 2400",
        tpsl: "--",
        status: "Open",
      }),
      expect.objectContaining({ status: "Rejected" }),
      expect.objectContaining({ status: "Canceled", rawStatus: "reduceOnlyCanceled", tpsl: "TP" }),
    ]);
  });
  // ── 逐表读状态与定向 Retry（SIGLA-519）────────────────────────────────────
  describe("全 DEX 持仓（SIGLA-910）", () => {
    const USER = "0x0000000000000000000000000000000000000001" as const;
    const xyzMarket = {
      coin: "xyz:XYZ100",
      displayName: "XYZ100",
      marginTiers: [{ lowerBound: safeBN(0), maxLeverage: 20 }],
      formatOfficialPriceFormatted: (value: { toString: () => string }) => value.toString(),
      formatSizeFormatted: (value: { toFixed: () => string }) => value.toFixed(),
    };

    function dexPositions(
      dex: string,
      collateralToken: number | undefined,
      accountValue: string,
      positions: ReadonlyArray<Position>,
    ): PerpsDexPositions {
      return {
        dex,
        collateralToken,
        account: new AccountSummary({
          address: USER,
          accountValue,
          totalMarginUsed: "0",
          withdrawable: "0",
          positions,
        }),
      };
    }

    function renderActivity() {
      return renderHook(() => usePortfolioActivity(USER, ACTIVE_MARKET_DATA_DEMAND, "en-US"), {
        wrapper: createWrapper(),
      });
    }

    it("HIP-3 持仓与主 DEX 持仓并列成行；uPnL / ROE 按所属 DEX 切片算，Value 单位取该 DEX 抵押币", () => {
      positionsHolder.extraMarkets = [xyzMarket];
      positionsHolder.dexes = [
        dexPositions("", 0, "1000", [
          new Position({
            coin: "ETH",
            signedSize: "1",
            entryPrice: "1500",
            leverage: 10,
            marginMode: "cross",
            marginUsed: "160",
          }),
        ]),
        dexPositions("xyz", 360, "300", [
          new Position({
            coin: "xyz:XYZ100",
            signedSize: "-2",
            entryPrice: "100",
            leverage: 5,
            marginMode: "isolated",
            liquidationPrice: "140",
            marginUsed: "36",
          }),
        ]),
      ];
      positionsHolder.markPx = new Map([["xyz:XYZ100", "90"]]);

      const { result } = renderActivity();
      const rows = result.current.activity.positions;

      expect(rows.map((row) => row.coin)).toEqual(["ETH", "xyz:XYZ100"]);
      const xyz = rows[1];
      // short 2 @100，mark 90：uPnL = −2 × (90 − 100) = +20；IM = 2 × 100 / 5 = 40 ⇒ ROE +50%。
      expect(xyz?.pnl).toBe("+$20.00 (+50.00%)");
      expect(xyz?.pnlTone).toBe("up");
      expect(xyz?.value).toBe("180.00 USDH");
      expect(xyz?.mark).toBe("90");
      expect(xyz?.liq).toBe("140");
      expect(xyz?.margin).toBe("$36.00 (Isolated)");
      expect(xyz?.side).toBe("short");
    });

    it("抵押币解析不到时 Value 不臆造 USDC，只印数值", () => {
      positionsHolder.extraMarkets = [xyzMarket];
      positionsHolder.dexes = [
        dexPositions("xyz", undefined, "300", [
          new Position({
            coin: "xyz:XYZ100",
            signedSize: "1",
            entryPrice: "100",
            leverage: 5,
            marginMode: "cross",
          }),
        ]),
      ];
      positionsHolder.markPx = new Map([["xyz:XYZ100", "110"]]);

      const { result } = renderActivity();

      expect(result.current.activity.positions[0]?.value).toBe("110.00");
    });
  });

  describe("三张历史表的按表读状态", () => {
    const USER = "0x0000000000000000000000000000000000000001" as const;

    function renderActivity() {
      return renderHook(() => usePortfolioActivity(USER, ACTIVE_MARKET_DATA_DEMAND, "en-US"), {
        wrapper: createWrapper(),
      });
    }

    it("query 成功返回零行才叫真实空历史（ready），加载中不宣称为空", () => {
      historyStateHolder.orders.hasData = false;
      const { result } = renderActivity();

      expect(result.current.orderHistory.kind).toBe("loading");
      // 同一轮里另外两张表照常 ready：一张表的状态不得污染另外两张。
      expect(result.current.tradeHistory).toMatchObject({ kind: "ready" });
      expect(result.current.fundingHistory).toEqual({ kind: "ready", rows: [] });
    });

    it("无缓存终态失败是 error，不被投影成 empty", () => {
      historyStateHolder.funding.hasData = false;
      historyStateHolder.funding.isError = true;
      const { result } = renderActivity();

      expect(result.current.fundingHistory.kind).toBe("error");
      expect(result.current.orderHistory.kind).toBe("ready");
      expect(result.current.tradeHistory.kind).toBe("ready");
    });

    it("有缓存时刷新失败保留 stale rows 并转 degraded", () => {
      historyStateHolder.trades.isError = true;
      const { result } = renderActivity();

      const trades = result.current.tradeHistory;
      expect(trades.kind).toBe("degraded");
      expect(trades).toMatchObject({
        rows: [
          expect.objectContaining({
            id: `perps-${dustFill.key}`,
          }),
        ],
      });
    });

    it("Retry 只重取该表来源 query，不碰另外两张表也不扇出账户活动", async () => {
      historyStateHolder.orders.hasData = false;
      historyStateHolder.orders.isError = true;
      const { result } = renderActivity();

      const read = result.current.orderHistory;
      if (read.kind !== "error") throw new Error(`expected error, got ${read.kind}`);
      await act(async () => {
        read.retry();
      });

      expect(historyStateHolder.orders.refetch).toHaveBeenCalledTimes(1);
      expect(historyStateHolder.trades.refetch).not.toHaveBeenCalled();
      expect(historyStateHolder.funding.refetch).not.toHaveBeenCalled();
    });

    it("连续点击 Retry 不制造并行手动重试", async () => {
      let settle = () => {};
      historyStateHolder.orders.hasData = false;
      historyStateHolder.orders.isError = true;
      historyStateHolder.orders.refetch.mockImplementation(
        () =>
          new Promise<unknown>((resolve) => {
            settle = () => {
              resolve(undefined);
            };
          }),
      );
      const { result } = renderActivity();

      act(() => {
        const read = result.current.orderHistory;
        if (read.kind !== "error") throw new Error(`expected error, got ${read.kind}`);
        read.retry();
        read.retry();
      });
      expect(historyStateHolder.orders.refetch).toHaveBeenCalledTimes(1);

      await act(async () => {
        settle();
      });
      historyStateHolder.orders.refetch.mockReset();
    });
    // 🔴 回归守卫：投影按 coin join perp markets，join 不上的行被整条丢掉。市场那条 query
    // 还在路上时，三张表的 rows 都是空的——旧实现靠聚合 isLoading（含 marketsLoading）挡住了
    // 这一帧，逐表状态若只看自己那条 query 就会把它判成「真实空历史」。
    it("perp markets 未就绪时三张表都停在 loading，不宣称空历史", () => {
      marketsStateHolder.isReady = false;
      marketsStateHolder.isLoading = true;
      const { result } = renderActivity();

      expect(result.current.orderHistory.kind).toBe("loading");
      expect(result.current.tradeHistory.kind).toBe("loading");
      expect(result.current.fundingHistory.kind).toBe("loading");
    });

    it("perp markets 读失败时三张表都是 error + Retry，而不是永久空态", async () => {
      marketsStateHolder.isReady = false;
      marketsStateHolder.isError = true;
      const { result } = renderActivity();

      expect(result.current.tradeHistory.kind).toBe("error");
      const read = result.current.tradeHistory;
      if (read.kind !== "error") throw new Error(`expected error, got ${read.kind}`);
      await act(async () => {
        read.retry();
      });
      // 失败的是联表来源，本表 query 好端端的，不该跟着抖。
      expect(marketsStateHolder.refetch).toHaveBeenCalledTimes(1);
      expect(historyStateHolder.trades.refetch).not.toHaveBeenCalled();
      expect(historyStateHolder.orders.refetch).not.toHaveBeenCalled();
    });
  });
});
