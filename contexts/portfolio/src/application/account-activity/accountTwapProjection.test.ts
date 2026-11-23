import { describe, expect, it } from "vitest";

import { DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES } from "./accountActivityPreferences";
import type { AccountActivityRowIdentity } from "./accountActivityProjection";
import { projectAccountTwap } from "./accountTwapProjection";

type Row = AccountActivityRowIdentity & { readonly id: string };

function row(
  id: string,
  type: "perps" | "spot",
  side: "buy" | "sell",
  marketKey: string,
  marketLabel: string,
): Row {
  return { id, type, side, marketKey, marketLabel };
}

const BTC_LONG = row("btc-long", "perps", "buy", "perp:BTC", "BTC-USDC");
const ETH_SHORT = row("eth-short", "perps", "sell", "perp:ETH", "ETH-USDC");
const PURR_BUY = row("purr-buy", "spot", "buy", "spot:PURR/USDC", "PURR/USDC");

const TABLES = {
  active: [BTC_LONG],
  history: [BTC_LONG, ETH_SHORT, PURR_BUY],
  fills: [ETH_SHORT],
};
const ALL = DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.twap;

function ids(rows: ReadonlyArray<Row>) {
  return rows.map((r) => r.id);
}

describe("TWAP 三子表的 Market / Type / Side 筛选（SIGLA-835）", () => {
  it("默认偏好下三子表原样返回，都不算筛空", () => {
    const result = projectAccountTwap(TABLES, ALL, undefined);

    expect(ids(result.active.visibleRows)).toEqual(["btc-long"]);
    expect(ids(result.history.visibleRows)).toEqual(["btc-long", "eth-short", "purr-buy"]);
    expect(ids(result.fills.visibleRows)).toEqual(["eth-short"]);
    expect([
      result.active.isFilteredEmpty,
      result.history.isFilteredEmpty,
      result.fills.isFilteredEmpty,
    ]).toEqual([false, false, false]);
  });

  it("Type 区分 Perps 与 Spot", () => {
    const spot = projectAccountTwap(TABLES, { ...ALL, type: "spot" }, undefined);
    expect(ids(spot.history.visibleRows)).toEqual(["purr-buy"]);

    const perps = projectAccountTwap(TABLES, { ...ALL, type: "perps" }, undefined);
    expect(ids(perps.history.visibleRows)).toEqual(["btc-long", "eth-short"]);
  });

  it("Side：buy = Long/Buy，sell = Short/Sell", () => {
    const sell = projectAccountTwap(TABLES, { ...ALL, side: "sell" }, undefined);
    expect(ids(sell.history.visibleRows)).toEqual(["eth-short"]);
    expect(ids(sell.fills.visibleRows)).toEqual(["eth-short"]);
    expect(sell.active.isFilteredEmpty).toBe(true);
  });

  it("Market 按 canonical key 命中；Active 跟随当前交易市场", () => {
    const eth = projectAccountTwap(TABLES, { ...ALL, market: "market:perp:ETH" }, undefined);
    expect(ids(eth.history.visibleRows)).toEqual(["eth-short"]);

    const active = projectAccountTwap(TABLES, { ...ALL, market: "active" }, "perp:BTC");
    expect(ids(active.history.visibleRows)).toEqual(["btc-long"]);
    expect(active.fills.isFilteredEmpty).toBe(true);
  });

  it("Market 选项取三子表并集，按 label 排序去重", () => {
    expect(projectAccountTwap(TABLES, ALL, undefined).marketOptions).toEqual([
      { value: "market:perp:BTC", label: "BTC-USDC" },
      { value: "market:perp:ETH", label: "ETH-USDC" },
      { value: "market:spot:PURR/USDC", label: "PURR/USDC" },
    ]);
  });

  it("子表本来零记录时不算筛空——即使筛选已设置", () => {
    const result = projectAccountTwap(
      { active: [], history: [], fills: [] },
      { type: "spot", side: "buy", market: "active" },
      "perp:BTC",
    );

    expect(result.active).toEqual({ visibleRows: [], isFilteredEmpty: false });
    expect(result.history).toEqual({ visibleRows: [], isFilteredEmpty: false });
    expect(result.fills).toEqual({ visibleRows: [], isFilteredEmpty: false });
  });
});
