import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { type TwapOrder } from "@sigla/perps";
import { PerpMarket } from "@sigla/perps/testing";
import { SpotMarket } from "@sigla/spot/testing";

import { projectTwapActivityRows } from "./accountTwapActivityRows";

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function twap(twapId: number, coin = "ETH"): TwapOrder {
  return {
    coin,
    side: "buy",
    size: new BigNumber("1"),
    executedSize: new BigNumber("0.5"),
    executedNotional: new BigNumber("1500"),
    totalMinutes: 30,
    randomize: false,
    reduceOnly: false,
    startTime: 1_770_000_000_000 + twapId,
    status: "finished",
    isBuy: true,
    hasExecution: true,
    averagePrice: new BigNumber("3000"),
    statusLabel: "Finished",
    isWaitingForTrigger: false,
    twapId,
  } satisfies TwapOrder;
}

const maps = { perpByCoin: new Map([["ETH", ETH]]), spotByCoin: new Map() };
const history = Array.from({ length: 5 }, (_value, index) => twap(index));

describe("projectTwapActivityRows", () => {
  it("给 limit 只截 History / Fill History，Active 不截（自己账户的 100 行窗口）", () => {
    const rows = projectTwapActivityRows({ active: history, history, fills: [] }, maps, "en-US", {
      limit: 2,
    });

    expect(rows.history).toHaveLength(2);
    expect(rows.active).toHaveLength(5);
  });

  it("省略 limit 即不截断（vault 只读视角展示读到的全部记录）", () => {
    const rows = projectTwapActivityRows({ active: [], history, fills: [] }, maps, "en-US");

    expect(rows.history).toHaveLength(5);
    expect(rows.history[0]).toMatchObject({ marketKey: "perp:ETH", side: "buy", type: "perps" });
  });

  it("spot 母单：History 行 coin（数量单位）取 base 显示名，Market 取 pair 显示名（ADR-0167）", () => {
    const tzero = new SpotMarket({
      name: "TZERO",
      tokenIdx: 1204,
      assetIndex: 1115,
      wsCoin: "@1115",
      szDecimals: 2,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0xtzero",
      isCanonical: false,
      isStrict: false,
      baseDisplayName: "USDT",
      quoteDisplayName: "USDC",
    });
    const spotTwap = twap(9, "@1115");
    const rows = projectTwapActivityRows(
      { active: [], history: [spotTwap], fills: [] },
      { perpByCoin: new Map(), spotByCoin: new Map([["@1115", tzero]]) },
      "en-US",
    );

    expect(rows.history[0]).toMatchObject({ coin: "USDT", market: "USDT/USDC", type: "spot" });
  });

  it("Active 行按品类发布判别市场：perp 母单带 PerpMarket，spot 母单带已解析的 SpotMarket（SIGLA-1222）", () => {
    const tzero = new SpotMarket({
      name: "TZERO",
      tokenIdx: 1204,
      assetIndex: 1115,
      wsCoin: "@1115",
      szDecimals: 2,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0xtzero",
      isCanonical: false,
      isStrict: false,
      baseDisplayName: "USDT",
      quoteDisplayName: "USDC",
    });
    const perpTwap = twap(1);
    const spotTwap = twap(2, "@1115");
    const rows = projectTwapActivityRows(
      { active: [perpTwap, spotTwap], history: [], fills: [] },
      { perpByCoin: new Map([["ETH", ETH]]), spotByCoin: new Map([["@1115", tzero]]) },
      "en-US",
    );

    expect(rows.active).toEqual([
      expect.objectContaining({ type: "perps", market: { kind: "perp", market: ETH } }),
      expect.objectContaining({ type: "spot", market: { kind: "spot", market: tzero } }),
    ]);
  });

  it("Active 行 spot 母单市场未解析：market.market 为 undefined，不借用 perp 分支", () => {
    const spotTwap = twap(3, "@9999");
    const rows = projectTwapActivityRows(
      { active: [spotTwap], history: [], fills: [] },
      { perpByCoin: new Map(), spotByCoin: new Map() },
      "en-US",
    );

    expect(rows.active[0]).toMatchObject({
      type: "spot",
      market: { kind: "spot", market: undefined },
    });
  });
});
