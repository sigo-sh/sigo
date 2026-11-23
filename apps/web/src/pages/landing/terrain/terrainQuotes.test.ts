import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  formatTerrainChange,
  formatTerrainPrice,
  projectTerrainQuotes,
  TERRAIN_COINS,
  terrainChangeTone,
  type QuoteAssetCtx,
  type QuoteUniverseEntry,
} from "./terrainQuotes";

/** 造一份 universe + 同序 assetCtxs（HL `metaAndAssetCtxs` 的契约就是同序同长）。 */
function fixture(entries: Array<[string, string, string]>): {
  universe: QuoteUniverseEntry[];
  assetCtxs: QuoteAssetCtx[];
} {
  return {
    universe: entries.map(([name]) => ({ name })),
    assetCtxs: entries.map(([, markPx, prevDayPx]) => ({ markPx, prevDayPx })),
  };
}

describe("projectTerrainQuotes", () => {
  it("按 TERRAIN_COINS 的顺序出行，与上游返回顺序无关", () => {
    const { universe, assetCtxs } = fixture([
      ["HYPE", "38.2", "36.5"],
      ["SOL", "204.6", "206.3"],
      ["ETH", "3281", "3245"],
      ["BTC", "97412", "95128"],
    ]);

    expect(projectTerrainQuotes(universe, assetCtxs).map((row) => row.coin)).toEqual([
      ...TERRAIN_COINS,
    ]);
  });

  it("按 index 对齐 universe ↔ assetCtxs，不按名字猜", () => {
    // 前面塞两个无关 coin：错误实现（如按 assetCtxs 顺序取前四条）会拿到别人的价格。
    const { universe, assetCtxs } = fixture([
      ["FARTCOIN", "1.11", "1.0"],
      ["kPEPE", "0.0091", "0.0088"],
      ["BTC", "97412", "95128"],
    ]);

    const rows = projectTerrainQuotes(universe, assetCtxs);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.markPx.toFixed()).toBe("97412");
  });

  it("缺的 coin 直接不出行（真数据或省略），不补零占位", () => {
    const { universe, assetCtxs } = fixture([
      ["BTC", "97412", "95128"],
      ["ETH", "3281", "3245"],
    ]);

    expect(projectTerrainQuotes(universe, assetCtxs).map((row) => row.coin)).toEqual([
      "BTC",
      "ETH",
    ]);
  });

  it("markPx ≤ 0 / 非数字 → 不出行（不画一条 $0 的假行）", () => {
    const { universe, assetCtxs } = fixture([
      ["BTC", "0", "95128"],
      ["ETH", "not-a-number", "3245"],
    ]);

    expect(projectTerrainQuotes(universe, assetCtxs)).toEqual([]);
  });

  it("24h 涨跌 =（mark − prevDay）/ prevDay，镜像 perps 的 Ticker.dailyChange.ratio", () => {
    const { universe, assetCtxs } = fixture([["BTC", "102", "100"]]);

    expect(projectTerrainQuotes(universe, assetCtxs)[0]?.change24h.toFixed()).toBe("0.02");
  });

  it("prevDayPx ≤ 0（新上市无昨收）→ 涨跌 0，不除零", () => {
    const { universe, assetCtxs } = fixture([["BTC", "97412", "0"]]);

    const row = projectTerrainQuotes(universe, assetCtxs)[0];
    expect(row?.change24h.isZero()).toBe(true);
    expect(row?.change24h.isFinite()).toBe(true);
  });
});

describe("formatTerrainPrice（分档小数）", () => {
  it.each([
    ["80450.31", "80,450"],
    ["10000", "10,000"],
    ["2449.3", "2,449.3"],
    ["96.17", "96.17"],
    ["1", "1.00"],
    ["0.043128", "0.0431"],
  ])("%s → %s", (input, expected) => {
    expect(formatTerrainPrice(new BigNumber(input))).toBe(expected);
  });
});

describe("formatTerrainChange / terrainChangeTone", () => {
  it.each([
    ["0.0241", "+2.41%", "up"],
    ["-0.0083", "-0.83%", "down"],
    ["0", "0.00%", "flat"],
  ])("%s → %s / %s", (input, text, tone) => {
    expect(formatTerrainChange(new BigNumber(input))).toBe(text);
    expect(terrainChangeTone(new BigNumber(input))).toBe(tone);
  });

  it("印出来是 0.00% 的微小涨幅不染色——着色口径跟着展示精度走，不跟着原值", () => {
    const tiny = new BigNumber("0.00001"); // = +0.001%
    expect(formatTerrainChange(tiny)).toBe("0.00%");
    expect(terrainChangeTone(tiny)).toBe("flat");
  });
});
