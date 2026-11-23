import { describe, expect, it } from "vitest";

import { hasNoTrades, type ProfileTradingActivity } from "./profileTradingActivity";

const empty: ProfileTradingActivity = {
  perps: { status: "ready", rows: [] },
  spot: { status: "ready", rows: [] },
  closed: { status: "ready", rows: [] },
  trades30d: 0,
};

describe("hasNoTrades", () => {
  it("读齐且全空、30 日零成交 = 没交易", () => {
    expect(hasNoTrades(empty)).toBe(true);
  });

  it("任一读还在加载 / 失败都不冒充没交易", () => {
    expect(hasNoTrades({ ...empty, closed: { status: "loading", rows: [] } })).toBe(false);
    expect(hasNoTrades({ ...empty, perps: { status: "error", rows: [] } })).toBe(false);
    expect(hasNoTrades({ ...empty, trades30d: undefined })).toBe(false);
  });

  it("近 30 日有成交就不是空", () => {
    expect(hasNoTrades({ ...empty, trades30d: 3 })).toBe(false);
  });
});
