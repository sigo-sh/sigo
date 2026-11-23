import { describe, expect, it } from "vitest";

import {
  activityMarketOptions,
  filterAccountActivityRows,
  projectAccountActivityRows,
  type AccountActivityRowIdentity,
} from "./accountActivityProjection";

interface TestRow extends AccountActivityRowIdentity {
  readonly id: string;
  readonly role?: "maker" | "taker";
}

const rows: ReadonlyArray<TestRow> = [
  {
    id: "perp-buy",
    type: "perps",
    side: "buy",
    role: "maker",
    marketKey: "perp:ETH",
    marketLabel: "ETH-USDC",
    marketFilterLabel: "ETH",
  },
  {
    id: "spot-sell",
    type: "spot",
    side: "sell",
    role: "taker",
    marketKey: "spot:@1",
    marketLabel: "PURR/USDC",
    marketFilterLabel: "PURR",
  },
  {
    id: "outcome-buy",
    type: "outcomes",
    side: "buy",
    role: "taker",
    marketKey: "outcome:#100",
    marketLabel: "Election · Yes",
    marketFilterLabel: "Election · Yes",
  },
];

describe("filterAccountActivityRows", () => {
  it("Type 能筛出真实的 Perps / Spot / Outcomes 行", () => {
    expect(filterAccountActivityRows(rows, { type: "perps" }).map((row) => row.id)).toEqual([
      "perp-buy",
    ]);
    expect(filterAccountActivityRows(rows, { type: "spot" }).map((row) => row.id)).toEqual([
      "spot-sell",
    ]);
    expect(filterAccountActivityRows(rows, { type: "outcomes" }).map((row) => row.id)).toEqual([
      "outcome-buy",
    ]);
  });

  it("Side、Role 与显式 market 组合筛选", () => {
    expect(
      filterAccountActivityRows(rows, {
        side: "sell",
        role: "taker",
        market: "market:spot:@1",
      }).map((row) => row.id),
    ).toEqual(["spot-sell"]);
  });

  it("Active 使用当前 Trade route 的 canonical identity", () => {
    expect(
      filterAccountActivityRows(rows, {
        market: "active",
        activeMarketKey: "outcome:#100",
      }).map((row) => row.id),
    ).toEqual(["outcome-buy"]);
    expect(filterAccountActivityRows(rows, { market: "active" })).toEqual([]);
  });

  it("Active 可匹配同一双边市场的多个 asset identity", () => {
    expect(
      filterAccountActivityRows(rows, {
        market: "active",
        activeMarketKeys: ["spot:@1", "outcome:#100"],
      }).map((row) => row.id),
    ).toEqual(["spot-sell", "outcome-buy"]);
  });

  it("过滤发生在调用方截断之前", () => {
    const manyRows = [
      ...Array.from({ length: 25 }, (_, index) => ({
        ...rows[0]!,
        id: `perp-${String(index)}`,
      })),
      rows[1]!,
    ];

    expect(filterAccountActivityRows(manyRows, { type: "spot" }).slice(0, 20)).toEqual([rows[1]]);
  });
});

describe("projectAccountActivityRows", () => {
  it.each(["Trade History", "Funding History", "Order History"])(
    "%s 严格按 filter → sort → 30 行窗口处理 31 条输入",
    () => {
      const manyRows = Array.from({ length: 31 }, (_, index) => ({
        id: String(index),
        sortValue: index,
        type: "perps" as const,
        side: "buy" as const,
        marketKey: "market:test",
        marketLabel: "Test",
      }));

      const projection = projectAccountActivityRows(
        manyRows,
        { type: "perps" },
        (filteredRows) => [...filteredRows].sort((left, right) => right.sortValue - left.sortValue),
        30,
      );

      expect(projection.filteredRows).toHaveLength(31);
      expect(projection.visibleRows).toHaveLength(30);
      expect(projection.visibleRows[0]?.sortValue).toBe(30);
      expect(projection.visibleRows.at(-1)?.sortValue).toBe(1);
    },
  );
});

describe("activityMarketOptions（SIGLA-1289，对齐官方 base 名 + active 置顶）", () => {
  const hip3Row: TestRow = {
    id: "hip3-buy",
    type: "perps",
    side: "buy",
    marketKey: "perp:xyz:TSLA",
    marketLabel: "xyz:TSLA-USDC",
    marketFilterLabel: "TSLA (xyz)",
  };

  it("从实际行去重生成选项，不把同 label 的不同 context identity 合并；perps 主 DEX / HIP-3 / spot / outcome 各自印 marketFilterLabel", () => {
    expect(activityMarketOptions([...rows, hip3Row])).toEqual([
      { value: "market:outcome:#100", label: "Election · Yes" },
      { value: "market:perp:ETH", label: "ETH" },
      { value: "market:spot:@1", label: "PURR" },
      { value: "market:perp:xyz:TSLA", label: "TSLA (xyz)" },
    ]);
  });

  it("同一选项列表里两个选项的候选 label 撞车（同 base 不同 quote 的 spot）——两者都回退印完整 pair 名", () => {
    const collidingRows: ReadonlyArray<TestRow> = [
      {
        id: "spot-hype-usdc",
        type: "spot",
        side: "buy",
        marketKey: "spot:@2",
        marketLabel: "HYPE/USDC",
        marketFilterLabel: "HYPE",
      },
      {
        id: "spot-hype-usdt",
        type: "spot",
        side: "sell",
        marketKey: "spot:@3",
        marketLabel: "HYPE/USDT",
        marketFilterLabel: "HYPE",
      },
    ];

    expect(activityMarketOptions(collidingRows)).toEqual([
      { value: "market:spot:@2", label: "HYPE/USDC" },
      { value: "market:spot:@3", label: "HYPE/USDT" },
    ]);
  });

  it("无 active 时纯字母序", () => {
    expect(activityMarketOptions([...rows, hip3Row]).map((option) => option.label)).toEqual([
      "Election · Yes",
      "ETH",
      "PURR",
      "TSLA (xyz)",
    ]);
  });

  it("给出 activeMarketKeys 时，命中的选项置顶（紧跟 All / Active 之后），其余仍按字母序", () => {
    expect(
      activityMarketOptions([...rows, hip3Row], { activeMarketKeys: ["spot:@1"] }).map(
        (option) => option.value,
      ),
    ).toEqual(["market:spot:@1", "market:outcome:#100", "market:perp:ETH", "market:perp:xyz:TSLA"]);
  });
});
