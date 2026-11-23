// @vitest-environment jsdom
// TWAP History 行投影的 Reduce Only 判据（SIGLA-515）：
// ① `reduceOnly` 是 TWAP 母单语义（HL twap state 的 `reduceOnly`，exchange endpoint 写作 `r`：
//    https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint），
//    终态只改 status，不改这条事实 —— 故 Finished / Terminated / Activated / Error 一视同仁；
// ② 值直接来自 `TwapOrder.reduceOnly`，不看 side / size / 是否成交 / 当前持仓二次推断；
// ③ 与同为 Yes/No 的 `randomize` 相互独立，不能串位。
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { type TwapOrder } from "@sigla/perps";
import { Fill, PerpMarket } from "@sigla/perps/testing";
import { ACTIVE_MARKET_DATA_DEMAND, safeBN, type Address } from "@sigla/shared-kernel";
import { SpotMarket } from "@sigla/spot/testing";

import { usePortfolioTwapActivity } from "./usePortfolioTwapActivity";

const USER = "0x0000000000000000000000000000000000000515" as Address;

const historyHolder = vi.hoisted(() => ({ rows: [] as ReadonlyArray<unknown> }));
const activeHolder = vi.hoisted(() => ({ rows: [] as ReadonlyArray<unknown> }));
const spotHolder = vi.hoisted(() => ({ markets: [] as ReadonlyArray<unknown> }));
const fillsHolder = vi.hoisted(() => ({
  rows: [] as ReadonlyArray<unknown>,
  markets: [] as ReadonlyArray<unknown>,
}));

const emptyQueryState = { data: [], isLoading: false, isError: false, refetch: vi.fn() };

// 只替换三个数据 hook，`Fill` / `PerpMarket` 两个读模型 entity 类保持真身——
// 子单成交行的 role 必须由真的 `Fill.crossed` 推导，结构化假 entity 会把该判据架空。
vi.mock("@sigla/perps", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/perps")>()),
  usePerpMarkets: () => ({ markets: fillsHolder.markets, isLoading: false }),
  useTwapHistory: () => ({ ...emptyQueryState, data: historyHolder.rows }),
  useTwapSliceFills: () => ({ ...emptyQueryState, data: fillsHolder.rows }),
  useTwapStates: () => ({ ...emptyQueryState, data: activeHolder.rows }),
}));
vi.mock("@sigla/spot", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/spot")>()),
  useSpotMarkets: () => ({ markets: spotHolder.markets, isLoading: false }),
}));

interface TwapFixture {
  readonly reduceOnly: boolean;
  readonly coin?: string;
  readonly isBuy?: boolean;
  readonly randomize?: boolean;
  readonly status?: TwapOrder["status"];
  readonly statusLabel?: string;
  readonly executedSize?: string;
  readonly twapId?: number;
  readonly triggerPrice?: string;
  readonly stopPrice?: string;
}

/** `TwapOrder` 在 `.` 门只发布为 type，故按其公开形状造结构化 fixture（含派生 getter 的取值）。 */
function twapOrder(fixture: TwapFixture): TwapOrder {
  const executedSize = safeBN(fixture.executedSize ?? "0.5");
  return {
    coin: fixture.coin ?? "BTC",
    side: (fixture.isBuy ?? true) ? "buy" : "sell",
    size: safeBN("2"),
    executedSize,
    executedNotional: safeBN("50000"),
    totalMinutes: 530,
    randomize: fixture.randomize ?? true,
    reduceOnly: fixture.reduceOnly,
    startTime: Date.UTC(2026, 7, 31, 10),
    status: fixture.status ?? "terminated",
    twapId: fixture.twapId ?? 17_470,
    createdTime: Date.UTC(2026, 7, 31, 10),
    isBuy: fixture.isBuy ?? true,
    hasExecution: executedSize.gt(0),
    averagePrice: executedSize.gt(0) ? safeBN("50000").div(executedSize) : undefined,
    statusLabel: fixture.statusLabel ?? "Terminated",
    isWaitingForTrigger: false,
    ...(fixture.triggerPrice !== undefined ? { triggerPrice: safeBN(fixture.triggerPrice) } : {}),
    ...(fixture.stopPrice !== undefined ? { stopPrice: safeBN(fixture.stopPrice) } : {}),
  };
}

function renderHistory(rows: ReadonlyArray<TwapOrder>) {
  historyHolder.rows = rows;
  return renderHook(() => usePortfolioTwapActivity(USER, "en-US", ACTIVE_MARKET_DATA_DEMAND)).result
    .current.history;
}

describe("usePortfolioTwapActivity：TWAP History 行的 Reduce Only", () => {
  it("reduceOnly=true 发布 Yes，reduceOnly=false 发布 No", () => {
    const history = renderHistory([
      twapOrder({ reduceOnly: true, twapId: 1 }),
      twapOrder({ reduceOnly: false, twapId: 2 }),
    ]);

    expect(history.map((row) => row.reduceOnly)).toEqual(["Yes", "No"]);
  });

  it("Reduce Only 与 Randomized 相互独立（两个 Yes/No 不串位）", () => {
    const history = renderHistory([
      twapOrder({ reduceOnly: true, randomize: false, twapId: 3 }),
      twapOrder({ reduceOnly: false, randomize: true, twapId: 4 }),
    ]);

    expect(history.map((row) => [row.reduceOnly, row.randomize])).toEqual([
      ["Yes", "No"],
      ["No", "Yes"],
    ]);
  });

  it("Finished / Terminated / Activated / Error 与零成交都用同一 Reduce Only 事实", () => {
    const statuses = [
      { status: "finished", statusLabel: "Finished" },
      { status: "terminated", statusLabel: "Terminated" },
      { status: "activated", statusLabel: "Activated" },
      { status: "error", statusLabel: "Error" },
    ] as const;

    const history = renderHistory(
      statuses.map((entry, index) =>
        twapOrder({
          reduceOnly: true,
          status: entry.status,
          statusLabel: entry.statusLabel,
          // 一半零成交：成交量不影响 Reduce Only。
          executedSize: index % 2 === 0 ? "0" : "0.5",
          twapId: 100 + index,
        }),
      ),
    );

    expect(history.map((row) => row.status)).toEqual([
      "finished",
      "terminated",
      "activated",
      "error",
    ]);
    expect(history.every((row) => row.reduceOnly === "Yes")).toBe(true);
  });
});

describe("usePortfolioTwapActivity：TWAP History 行照稿的 KV 形状（SIGLA-834）", () => {
  it("数值不带单位：Total / Executed Size 按 szDecimals、均价按 HL 价格规则，标题用 canonical 市场名", () => {
    fillsHolder.markets = [BTC_MARKET];
    const [row] = renderHistory([twapOrder({ reduceOnly: false, executedSize: "0.5" })]);

    expect(row).toMatchObject({
      market: "BTC-USDC",
      totalSizeValue: "2.00000",
      executedSizeValue: "0.50000",
      averagePriceValue: "100,000",
    });
  });

  it("零成交的 Executed Size / Average Price 发布 null（无值语义，壳弱化并印占位）", () => {
    fillsHolder.markets = [BTC_MARKET];
    const [row] = renderHistory([twapOrder({ reduceOnly: false, executedSize: "0" })]);

    expect(row?.executedSizeValue).toBeNull();
    expect(row?.averagePriceValue).toBeNull();
  });

  it("Total Runtime 按 HH:MM:SS 发布（530 分钟 = 08:50:00）", () => {
    const [row] = renderHistory([twapOrder({ reduceOnly: false })]);

    expect(row?.totalRuntime).toBe("08:50:00");
  });

  it("Trigger Price / Max·Min Price 按 HL 价格规则发布；缺省发布 null", () => {
    fillsHolder.markets = [BTC_MARKET];
    const [withTrigger, plain] = renderHistory([
      twapOrder({ reduceOnly: false, twapId: 1, triggerPrice: "64000", stopPrice: "65000" }),
      twapOrder({ reduceOnly: false, twapId: 2 }),
    ]);

    expect(withTrigger?.triggerPriceValue).toBe("64,000");
    expect(withTrigger?.maxMinPriceValue).toBe("65,000");
    expect(plain?.triggerPriceValue).toBeNull();
    expect(plain?.maxMinPriceValue).toBeNull();
  });

  it("waitingForTrigger / stopped 状态原样发布", () => {
    const history = renderHistory([
      twapOrder({ reduceOnly: false, twapId: 1, status: "waitingForTrigger" }),
      twapOrder({ reduceOnly: false, twapId: 2, status: "stopped" }),
    ]);

    expect(history.map((row) => row.status)).toEqual(["waitingForTrigger", "stopped"]);
  });

  it("同一母单同一秒内的两条状态事件 id 不撞（行 key 唯一）", () => {
    const history = renderHistory([
      twapOrder({ reduceOnly: false, twapId: 17_838, status: "waitingForTrigger" }),
      twapOrder({ reduceOnly: false, twapId: 17_838, status: "activated" }),
    ]);

    expect(new Set(history.map((row) => row.id)).size).toBe(2);
  });

  it("市场未解析时标题退回 coin", () => {
    fillsHolder.markets = [];
    const [row] = renderHistory([twapOrder({ reduceOnly: false })]);

    expect(row?.market).toBe("BTC");
  });
});

const BTC_MARKET = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

/** 子单成交 fixture：角色只由 HL `crossed` 决定，fee 两笔同号同额，防止实现按 fee 反推。 */
function sliceFill(
  tid: number,
  crossed: boolean,
  hash = "0x2222222222222222222222222222222222222222222222222222222222222222",
): Fill {
  return new Fill({
    oid: 58_948_658_568,
    tid,
    coin: "BTC",
    side: "buy",
    price: "50000",
    size: "0.001",
    timestamp: Date.UTC(2026, 7, 31, 10, tid),
    crossed,
    fee: "0.0125",
    closedPnl: "0",
    hash,
  });
}

/** HL `userTwapSliceFills` 的子单成交 hash 恒为全 0 占位符（官方文档原话 "TWAP fills have a hash of 0"）。 */
const ZERO_HASH = "0x0000000000000000000000000000000000000000000000000000000000000000";

function renderFills(fills: ReadonlyArray<Fill>) {
  historyHolder.rows = [];
  fillsHolder.rows = fills;
  fillsHolder.markets = [BTC_MARKET];
  return renderHook(() => usePortfolioTwapActivity(USER, "en-US", ACTIVE_MARKET_DATA_DEMAND)).result
    .current.fills;
}

describe("usePortfolioTwapActivity：TWAP 子单成交行的 Maker/Taker（SIGLA-518）", () => {
  it("与 Trade History 同一 published row 契约，role 取 Fill 的 canonical 值", () => {
    const fills = renderFills([sliceFill(1, true), sliceFill(2, false)]);

    expect(fills.map((row) => row.role)).toEqual(["taker", "maker"]);
    expect(fills.map((row) => row.fee)).toEqual(["0.0125 USDC", "0.0125 USDC"]);
  });
});

describe("usePortfolioTwapActivity：TWAP 子单成交行的 hash（SIGLA-834）", () => {
  // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
  // （userTwapSliceFills：hash 恒全 0；testnet 实测两个账户全部子单同样全 0）。
  it("照发 HL 原生 hash；全 0 占位符不可链 explorer", () => {
    const fills = renderFills([sliceFill(1, true), sliceFill(3, true, ZERO_HASH)]);

    expect(fills.map((row) => [row.hash, row.hasExplorerLink])).toEqual([
      ["0x2222222222222222222222222222222222222222222222222222222222222222", true],
      [ZERO_HASH, false],
    ]);
  });
});

const PURR_SPOT = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "PURR/USDC",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0xpurr",
  isCanonical: true,
  isStrict: true,
});

function renderActivity() {
  return renderHook(() => usePortfolioTwapActivity(USER, "en-US", ACTIVE_MARKET_DATA_DEMAND)).result
    .current;
}

describe("usePortfolioTwapActivity：三子表行的筛选身份（SIGLA-835）", () => {
  it("History 行按 coin 语法定品类：perps 用 perp 市场，spot 用 spot 市场名与精度", () => {
    fillsHolder.markets = [BTC_MARKET];
    spotHolder.markets = [PURR_SPOT];
    historyHolder.rows = [
      twapOrder({ reduceOnly: false, twapId: 1, isBuy: false }),
      twapOrder({ reduceOnly: false, twapId: 2, coin: "PURR/USDC", executedSize: "0.5" }),
    ];

    const [perp, spot] = renderActivity().history;

    expect(perp).toMatchObject({
      type: "perps",
      side: "sell",
      marketKey: "perp:BTC",
      marketLabel: "BTC-USDC",
    });
    expect(spot).toMatchObject({
      type: "spot",
      side: "buy",
      marketKey: "spot:PURR/USDC",
      marketLabel: "PURR/USDC",
      market: "PURR/USDC",
      totalSizeValue: "2",
    });
  });

  it("spot 市场未解析时仍按 spot 分类，标题退回 coin", () => {
    spotHolder.markets = [];
    historyHolder.rows = [twapOrder({ reduceOnly: false, coin: "@107" })];

    expect(renderActivity().history[0]).toMatchObject({
      type: "spot",
      marketKey: "spot:@107",
      market: "@107",
    });
  });

  it("Fill History 行带与 Trade History 同一套身份", () => {
    historyHolder.rows = [];
    fillsHolder.rows = [sliceFill(1, true)];
    fillsHolder.markets = [BTC_MARKET];

    expect(renderActivity().fills[0]).toMatchObject({
      type: "perps",
      side: "buy",
      marketKey: "perp:BTC",
      marketLabel: "BTC-USDC",
    });
  });

  it("Active 行携带母单与 perp 市场；spot 母单无 perp 市场、按 spot 分类", () => {
    fillsHolder.markets = [BTC_MARKET];
    spotHolder.markets = [PURR_SPOT];
    const btc = twapOrder({ reduceOnly: false, twapId: 7, status: "activated" });
    const purr = twapOrder({ reduceOnly: false, twapId: 8, coin: "PURR/USDC", isBuy: false });
    activeHolder.rows = [btc, purr];

    const [perpRow, spotRow] = renderActivity().active;

    expect(perpRow).toMatchObject({
      id: "7",
      twap: btc,
      type: "perps",
      market: { kind: "perp", market: BTC_MARKET },
    });
    expect(spotRow).toMatchObject({
      id: "8",
      twap: purr,
      type: "spot",
      side: "sell",
      marketKey: "spot:PURR/USDC",
      market: { kind: "spot", market: PURR_SPOT },
    });
  });
});
