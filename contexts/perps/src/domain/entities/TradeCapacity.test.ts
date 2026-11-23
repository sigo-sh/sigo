import { describe, expect, it } from "vitest";

import { TradeCapacity } from "./TradeCapacity";

/**
 * 数字取 2026-08-17 HL testnet 实测快照（账户持逐仓空 0.3 ETH，mark 1899.5）：
 * 买 584.97002 / 卖 534.196385，差 50.77 = 逐仓净值 22.29 + 名义/杠杆 28.49。
 * 卖侧恰等于 `spotClearinghouseState.tokenToAvailableAfterMaintenance[USDC]`——
 * 这正是修复前 Sigla 两侧都印的那个数（SIGLA-70）。
 */
function capacity(): TradeCapacity {
  return new TradeCapacity({
    coin: "ETH",
    availableToTrade: ["584.97002", "534.196385"],
    maxTradeSzs: ["6.1592", "5.6246"],
    markPx: "1899.5",
    tradingMode: { marginMode: "cross", leverage: 10 },
  });
}

describe("TradeCapacity — 逐方向额度", () => {
  it("availableFor 按方向各取一档", () => {
    expect(capacity().availableFor("buy").toFixed()).toBe("584.97002");
    expect(capacity().availableFor("sell").toFixed()).toBe("534.196385");
  });

  it("maxTradeSizeFor 按方向直取服务端原始值（服务端已按 markPx 算好）", () => {
    expect(capacity().maxTradeSizeFor("buy").toFixed()).toBe("6.1592");
    expect(capacity().maxTradeSizeFor("sell").toFixed()).toBe("5.6246");
  });

  it("限价挂被动侧 → 按 mark/limit 换算（买单低于 mark、卖单高于 mark）", () => {
    // 买侧 1800 < mark 1899.5 = 被动侧 → 6.1592 × 1899.5 / 1800
    expect(capacity().maxSizeFor("buy", "1800").toFixed(4)).toBe("6.4997");
    // 卖侧 2000 > mark = 被动侧 → 5.6246 × 1899.5 / 2000（价高则同样保证金买得起的量更少）
    expect(capacity().maxSizeFor("sell", "2000").toFixed(4)).toBe("5.3420");
  });

  it("限价挂主动侧 → 不换算，仍按服务端 mark 口径保守取值", () => {
    expect(capacity().maxSizeFor("buy", "2000").toFixed()).toBe("6.1592");
    expect(capacity().maxSizeFor("sell", "1800").toFixed()).toBe("5.6246");
  });

  it("限价 ≤ 0 / 非数（用户正在输入或清空）→ 不参与换算，不产出 Infinity", () => {
    expect(capacity().maxSizeFor("buy", "0").toFixed()).toBe("6.1592");
    expect(capacity().maxSizeFor("buy", "abc").toFixed()).toBe("6.1592");
  });
});

/**
 * 2026-09-16 HL testnet 实测（SIGLA-724）：ETH isolated 20x、无持仓。testnet ETH marginTable 53
 * = `0→25x / 20000→10x / 50000→5x`，20x 下名义额封在 $20,000 ⇒ 服务端
 * `maxTradeSzs = 20000 ÷ 2392.6 = 8.3591`，而 1204.784133 × 20 ÷ 2392.6 ≈ 10.0709。
 */
function tierCappedCapacity(): TradeCapacity {
  return new TradeCapacity({
    coin: "ETH",
    availableToTrade: ["1204.784133", "1204.784133"],
    maxTradeSzs: ["8.3591", "8.3591"],
    markPx: "2392.6",
    tradingMode: { marginMode: "isolated", leverage: 20 },
  });
}

describe("TradeCapacity — 杠杆上限（不含 margin tier 封顶）", () => {
  it("服务端值被 tier 封顶时 → 按 可用额 × 杠杆 ÷ mark 反算，大于服务端值", () => {
    expect(tierCappedCapacity().leverageCapSizeFor("buy").toFixed(4)).toBe("10.0709");
    expect(tierCappedCapacity().maxSizeFor("buy").toFixed()).toBe("8.3591");
  });

  it("服务端值不小于反算值 1% 以上 → 取服务端值（官方 `d*1.01>_&&(_=d)`）", () => {
    // SIGLA-70 快照未触 tier：584.97002 × 10 ÷ 1899.5 ≈ 3.0796 < 6.1592 ⇒ 取服务端
    expect(capacity().leverageCapSizeFor("buy").toFixed()).toBe("6.1592");
  });

  it("限价挂被动侧 → 与 maxSizeFor 同一换算系数", () => {
    // 买单限价 2000 < mark = 被动侧 → × 2392.6 / 2000；卖单限价 2000 < mark = 主动侧 → 不换
    expect(tierCappedCapacity().leverageCapSizeFor("buy", "2000").toFixed(4)).toBe("12.0478");
    expect(tierCappedCapacity().leverageCapSizeFor("sell", "2000").toFixed(4)).toBe("10.0709");
  });
});
