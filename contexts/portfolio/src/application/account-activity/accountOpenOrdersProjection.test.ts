// Open Orders 面板投影（SIGLA-513）—— 混合 Perps / Spot / Outcomes 行的组合过滤、
// Active/显式市场、八 key 双向排序、缺失值与 tie、以及「筛没了 vs 账户零挂单」两类空态。
import { describe, expect, it } from "vitest";

import { OutcomeMarket, OutcomeOpenOrder } from "@sigla/outcome/testing";
import { Order, PerpMarket } from "@sigla/perps/testing";
import { SpotMarket, SpotOpenOrder } from "@sigla/spot/testing";

import type { AccountOpenOrderRow } from "./accountActivityRows";
import { projectAccountOpenOrders } from "./accountOpenOrdersProjection";

const SOL = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});
const ETH_SPOT = new SpotMarket({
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
});
const OUTCOME = new OutcomeMarket({
  outcomeId: 7003,
  name: "Yes",
  questionName: "Will it ship?",
  quoteToken: "USDC",
  szDecimals: 2,
  minNotional: 1,
});

const perpRow: AccountOpenOrderRow = {
  type: "perps",
  side: "buy",
  marketKey: "perp:SOL",
  marketLabel: "SOL-USD",
  market: SOL,
  order: new Order({
    oid: 1,
    coin: "SOL",
    side: "buy",
    limitPrice: "180",
    size: "2",
    originalSize: "4",
    timestamp: 300,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
  }),
};

const spotRow: AccountOpenOrderRow = {
  type: "spot",
  side: "sell",
  marketKey: "spot:@1",
  marketLabel: "ETH/USDC",
  market: ETH_SPOT,
  order: new SpotOpenOrder({
    oid: 2,
    coin: "@1",
    side: "sell",
    limitPx: "2500",
    sz: "1",
    origSz: "1",
    timestamp: 100,
    orderType: "Limit",
  }),
};

const outcomeRow: AccountOpenOrderRow = {
  type: "outcomes",
  side: "buy",
  marketKey: "outcome:7003",
  marketLabel: "Will it ship? · Yes",
  market: OUTCOME,
  outcomeSide: "yes",
  outcomeUnit: "Yes",
  order: new OutcomeOpenOrder({
    oid: 3,
    coin: OUTCOME.yesCoin,
    side: "buy",
    limitPrice: "0.4",
    size: "10",
    originalSize: "10",
    timestamp: 200,
    orderType: "Limit",
  }),
};

const rows = [perpRow, spotRow, outcomeRow];

/** 未筛选、未排序的基线输入（各用例只覆盖自己关心的那几项）。 */
function project(overrides: Partial<Parameters<typeof projectAccountOpenOrders>[0]> = {}) {
  return projectAccountOpenOrders({
    rows,
    filter: {},
    hasActiveFilters: false,
    ordering: null,
    ...overrides,
  });
}

const oids = (projection: ReturnType<typeof project>) =>
  projection.visibleRows.map((row) => row.order.oid);

describe("projectAccountOpenOrders", () => {
  it("无显式 ordering 时保留权威输入顺序", () => {
    expect(oids(project())).toEqual([1, 2, 3]);
  });

  it("Type 逐个筛出真实所属 context 的挂单", () => {
    expect(oids(project({ filter: { type: "perps" } }))).toEqual([1]);
    expect(oids(project({ filter: { type: "spot" } }))).toEqual([2]);
    expect(oids(project({ filter: { type: "outcomes" } }))).toEqual([3]);
  });

  it("Type × Side 组合过滤", () => {
    expect(oids(project({ filter: { type: "perps", side: "buy" } }))).toEqual([1]);
    expect(oids(project({ filter: { type: "perps", side: "sell" } }))).toEqual([]);
    expect(oids(project({ filter: { side: "buy" } }))).toEqual([1, 3]);
  });

  it("Market 支持 Active（canonical identity）与显式市场", () => {
    expect(oids(project({ filter: { market: "active", activeMarketKey: "perp:SOL" } }))).toEqual([
      1,
    ]);
    expect(
      oids(project({ filter: { market: "active", activeMarketKey: "outcome:7003" } })),
    ).toEqual([3]);
    expect(oids(project({ filter: { market: "market:spot:@1" } }))).toEqual([2]);
  });

  it("八个 key 均可双向排序，且读的是未格式化字段", () => {
    const ascending = {
      // 时间是数值型 timestamp：spot(100) < outcome(200) < perp(300)。
      time: [2, 3, 1],
      // 身份值按串比较：ETH/USDC < SOL-USD < Will it ship? · Yes。
      market: [2, 1, 3],
      // BigNumber 比较：1 < 2 < 10（字符串比较会把 "10" 排到 "2" 前）。
      size: [2, 1, 3],
      originalSize: [2, 1, 3],
      // 名义额：0.4×10=4 < 2×180=360 < 1×2500=2500。
      orderValue: [3, 1, 2],
      price: [3, 1, 2],
    } as const;
    Object.entries(ascending).forEach(([column, expected]) => {
      expect(oids(project({ ordering: { column, direction: "asc" } }))).toEqual(expected);
      expect(oids(project({ ordering: { column, direction: "desc" } }))).toEqual(
        [...expected].reverse(),
      );
    });
  });

  it("Direction 排序值是显示文案而非裸 side（SIGLA-1240）：Buy(outcome) < Long(perp) < Sell(spot)", () => {
    expect(oids(project({ ordering: { column: "direction", direction: "asc" } }))).toEqual([
      3, 1, 2,
    ]);
    expect(oids(project({ ordering: { column: "direction", direction: "desc" } }))).toEqual([
      2, 1, 3,
    ]);
  });

  it("同值 key（type 三行同为 Limit）保持稳定输入顺序，升降序皆然", () => {
    expect(oids(project({ ordering: { column: "type", direction: "asc" } }))).toEqual([1, 2, 3]);
    expect(oids(project({ ordering: { column: "type", direction: "desc" } }))).toEqual([1, 2, 3]);
  });

  it("整仓 TP/SL 的 orderValue 展示缺失，但排序值按 origSz=0 恒为 0（SIGLA-1240：不再恒排末尾）", () => {
    // 整仓 TP/SL 的 perps 挂单没有展示用名义额（协议零 size 哨兵），但排序键 origSz=0 → 0。
    const closeAll: AccountOpenOrderRow = {
      ...perpRow,
      order: new Order({
        oid: 9,
        coin: "SOL",
        side: "buy",
        limitPrice: "180",
        size: "0",
        originalSize: "0",
        timestamp: 400,
        reduceOnly: true,
        orderType: "Take Profit Market",
        triggerCondition: "Above 200",
        triggerPrice: "200",
        tif: null,
        isPositionTpsl: true,
      }),
    };
    expect(closeAll.order.orderValue).toBeUndefined();
    expect(closeAll.order.orderValueSortKey.toFixed()).toBe("0");
    const withMissing = { rows: [closeAll, ...rows] };
    // 升序：0（closeAll） < 4（outcome） < 720（perp） < 2500（spot）。
    expect(
      oids(project({ ...withMissing, ordering: { column: "orderValue", direction: "asc" } })),
    ).toEqual([9, 3, 1, 2]);
    expect(
      oids(project({ ...withMissing, ordering: { column: "orderValue", direction: "desc" } })),
    ).toEqual([2, 1, 3, 9]);
  });

  it("市场选项从未过滤的全量行派生（选中一个市场后其余选项不消失）", () => {
    expect(project({ filter: { market: "market:spot:@1" } }).marketOptions).toEqual([
      { value: "market:spot:@1", label: "ETH/USDC" },
      { value: "market:perp:SOL", label: "SOL-USD" },
      { value: "market:outcome:7003", label: "Will it ship? · Yes" },
    ]);
  });

  it("筛完零命中与账户零挂单是两种反馈", () => {
    const filteredEmpty = project({
      filter: { type: "perps", side: "sell" },
      hasActiveFilters: true,
    });
    expect(filteredEmpty.isFilteredEmpty).toBe(true);
    expect(filteredEmpty.totalCount).toBe(3);
    expect(filteredEmpty.matchingCount).toBe(0);

    const noOrders = project({ rows: [], hasActiveFilters: true });
    expect(noOrders.isFilteredEmpty).toBe(false);
    expect(noOrders.totalCount).toBe(0);

    // 没有生效筛选时零命中只可能来自零挂单，不该走「筛没了」文案。
    expect(project({ filter: { type: "perps", side: "sell" } }).isFilteredEmpty).toBe(false);
  });

  it("撤单范围 = 可见投影：被筛掉的挂单不在 visibleRows 里", () => {
    const visible = project({ filter: { type: "perps" }, hasActiveFilters: true }).visibleRows;
    expect(visible).toEqual([perpRow]);
    expect(visible).not.toContain(spotRow);
    expect(visible).not.toContain(outcomeRow);
  });
});
