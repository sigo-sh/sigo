import { describe, expect, it } from "vitest";

import type { HlOrderIntent } from "../protocol/hlOrderProtocol";
import { adverseMovePct, closeSizeOf, quoteHlOrder, type HlOrderMarket } from "./hlOrderQuote";

const BTC: HlOrderMarket = {
  marketType: "perp",
  coin: "BTC",
  assetId: 0,
  szDecimals: 5,
  markPx: "100000",
};

function intent(overrides: Partial<HlOrderIntent>): HlOrderIntent {
  return {
    venue: "hl",
    network: "testnet",
    account: "0xabc",
    action: "order",
    marketType: "perp",
    coin: "BTC",
    label: "BTC",
    side: "buy",
    size: null,
    notionalUsd: "1000",
    orderType: "market",
    limitPx: null,
    tif: "Ioc",
    reduceOnly: false,
    tpTriggerPx: null,
    slTriggerPx: null,
    closeFraction: null,
    ...overrides,
  };
}

const AS_OF = "2026-10-31T00:00:00.000Z";

describe("quoteHlOrder", () => {
  it("市价买按金额：数量 = 金额 ÷ mark（截到 szDecimals），IOC 限价 = mark × (1 + 3%)", () => {
    const result = quoteHlOrder(intent({}), BTC, { leverage: 20, maxSize: "0.5" }, AS_OF);
    expect(result).toMatchObject({
      ok: true,
      quote: {
        markPx: "100000",
        size: "0.01",
        price: "103000",
        notionalUsd: "1000.00",
        adverseDeviationPct: "3.0000",
        leverage: 20,
        maxSize: "0.5",
      },
      wire: {
        asset: 0,
        grouping: "na",
        legs: [
          {
            isBuy: true,
            px: "103000",
            sz: "0.01",
            reduceOnly: false,
            type: { limit: { tif: "Ioc" } },
          },
        ],
      },
    });
  });

  it("限价卖：价格按 5 位有效数字向不利方向取整（卖单 ceil），notional 按限价算、偏离按 mark", () => {
    const eth: HlOrderMarket = { ...BTC, coin: "ETH", assetId: 1, szDecimals: 4, markPx: "2500" };
    const result = quoteHlOrder(
      intent({
        coin: "ETH",
        side: "sell",
        size: "0.123456",
        notionalUsd: null,
        orderType: "limit",
        limitPx: "2400.123",
        tif: "Gtc",
      }),
      eth,
      null,
      AS_OF,
    );
    // 2400.123 → 5 sig figs 且 ≤ 6 − 4 = 2 位小数：2400.1（卖单 ceil 到 2400.2）；数量截 4 位 0.1234
    expect(result).toMatchObject({
      ok: true,
      quote: {
        price: "2400.2",
        size: "0.1234",
        notionalUsd: "296.18",
        adverseDeviationPct: "3.9920",
      },
      wire: {
        legs: [{ isBuy: false, px: "2400.2", sz: "0.1234", type: { limit: { tif: "Gtc" } } }],
      },
    });
  });

  it("带 tp / sl：grouping normalTpsl，触发腿反向 reduce-only、整单数量、市价触发", () => {
    const result = quoteHlOrder(
      intent({ size: "0.01", notionalUsd: null, tpTriggerPx: "110000", slTriggerPx: "95000" }),
      BTC,
      null,
      AS_OF,
    );
    expect(result).toMatchObject({
      ok: true,
      quote: { tpTriggerPx: "110000", slTriggerPx: "95000" },
      wire: {
        grouping: "normalTpsl",
        legs: [
          { isBuy: true },
          {
            isBuy: false,
            px: "106700",
            sz: "0.01",
            reduceOnly: true,
            type: { trigger: { isMarket: true, triggerPx: "110000", tpsl: "tp" } },
          },
          {
            isBuy: false,
            px: "92150",
            sz: "0.01",
            reduceOnly: true,
            type: { trigger: { isMarket: true, triggerPx: "95000", tpsl: "sl" } },
          },
        ],
      },
    });
  });

  it("多单止盈不高于入场价 / 止损不低于入场价 → invalid_input", () => {
    expect(quoteHlOrder(intent({ tpTriggerPx: "99000" }), BTC, null, AS_OF)).toMatchObject({
      ok: false,
      error: "invalid_input",
    });
    expect(quoteHlOrder(intent({ slTriggerPx: "101000" }), BTC, null, AS_OF)).toMatchObject({
      ok: false,
      error: "invalid_input",
    });
  });

  it("数量截到 0（低于一个 lot）→ invalid_input，不下 0 数量单", () => {
    expect(quoteHlOrder(intent({ notionalUsd: "0.0001" }), BTC, null, AS_OF)).toMatchObject({
      ok: false,
      error: "invalid_input",
    });
  });

  it("mark 不是正数（读不到行情）→ connector_unavailable，fail-closed", () => {
    expect(quoteHlOrder(intent({}), { ...BTC, markPx: "0" }, null, AS_OF)).toMatchObject({
      ok: false,
      error: "connector_unavailable",
    });
  });

  it("spot 用 asset id = 10000 + index、MAX_DECIMALS = 8", () => {
    const hype: HlOrderMarket = {
      marketType: "spot",
      coin: "@107",
      assetId: 10107,
      szDecimals: 2,
      markPx: "41.234",
    };
    const result = quoteHlOrder(
      intent({ marketType: "spot", coin: "@107", side: "sell", notionalUsd: "100" }),
      hype,
      null,
      AS_OF,
    );
    // 100 ÷ 41.234 = 2.4251… → 2.42；IOC 卖价 41.234 × 0.97 = 39.99698 → 5 sig figs ceil 39.997
    expect(result).toMatchObject({
      ok: true,
      quote: { size: "2.42", price: "39.997", notionalUsd: "99.79", leverage: null },
      wire: { asset: 10107, legs: [{ isBuy: false, px: "39.997", sz: "2.42" }] },
    });
  });
});

describe("adverseMovePct", () => {
  it("买单涨为不利（正）、卖单跌为不利（正）；起点非正 → 0", () => {
    expect(adverseMovePct("buy", "100000", "106000")).toBe("6.0000");
    expect(adverseMovePct("sell", "100000", "106000")).toBe("-6.0000");
    expect(adverseMovePct("sell", "2500", "2400")).toBe("4.0000");
    expect(adverseMovePct("buy", "0", "1")).toBe("0.0000");
  });
});

describe("closeSizeOf（SIGLA-1836）", () => {
  it("|仓位| × 比例；报价再按 szDecimals 向下截断（部分平不多平）", () => {
    expect(closeSizeOf("0.0042", "1")).toBe("0.0042");
    expect(closeSizeOf("0.00333", "0.5")).toBe("0.001665");
    // 批准时以确认卡数量封顶：仓位长大不多平，缩小照现仓位
    expect(closeSizeOf("0.009", "1", "0.002")).toBe("0.002");
    expect(closeSizeOf("0.001", "1", "0.002")).toBe("0.001");
    const quoted = quoteHlOrder(
      intent({
        side: "sell",
        notionalUsd: null,
        size: closeSizeOf("0.00333", "0.5"),
        reduceOnly: true,
      }),
      BTC,
      null,
      "t",
    );
    expect(quoted.ok && quoted.quote.size).toBe("0.00166");
  });
});
