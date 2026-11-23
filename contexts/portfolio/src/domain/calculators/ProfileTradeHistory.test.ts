import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { closedTradesOf, countTradesSince, type ProfileFill } from "./ProfileTradeHistory";

const DAY = 86_400_000;

function fill(overrides: Partial<ProfileFill> & { key: string }): ProfileFill {
  return {
    coin: "BTC",
    dir: "Open Long",
    timestamp: 1_000,
    size: new BigNumber("1"),
    tradeValue: new BigNumber("100"),
    netClosedPnl: new BigNumber("0"),
    ...overrides,
  };
}

describe("closedTradesOf", () => {
  it("只取 Close 方向的成交，方向取被平掉的那一侧", () => {
    const rows = closedTradesOf([
      fill({ key: "a", dir: "Open Long" }),
      fill({ key: "b", dir: "Close Long", netClosedPnl: new BigNumber("12.5") }),
      fill({ key: "c", dir: "Close Short", coin: "ETH", netClosedPnl: new BigNumber("-3") }),
      fill({ key: "d", dir: "Buy" }),
    ]);
    expect(rows.map((r) => [r.key, r.side, r.coin])).toEqual([
      ["b", "long", "BTC"],
      ["c", "short", "ETH"],
    ]);
    expect(rows[0]?.pnlUsdc.toFixed()).toBe("12.5");
    expect(rows[1]?.pnlUsdc.toFixed()).toBe("-3");
  });

  it("按时间倒序，最多 limit 条", () => {
    const rows = closedTradesOf(
      [
        fill({ key: "old", dir: "Close Long", timestamp: 1 }),
        fill({ key: "new", dir: "Close Long", timestamp: 3 }),
        fill({ key: "mid", dir: "Close Long", timestamp: 2 }),
      ],
      2,
    );
    expect(rows.map((r) => r.key)).toEqual(["new", "mid"]);
  });
});

describe("countTradesSince", () => {
  it("只数窗口内的成交", () => {
    const now = 40 * DAY;
    const fills = [
      fill({ key: "a", timestamp: now - 31 * DAY }),
      fill({ key: "b", timestamp: now - 29 * DAY }),
      fill({ key: "c", timestamp: now - 1 }),
    ];
    expect(countTradesSince(fills, now - 30 * DAY)).toBe(2);
  });
});
