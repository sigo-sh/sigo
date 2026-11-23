import { describe, expect, it } from "vitest";

import {
  normalizeSignalTicker,
  webhookSignalCheck,
  withWebhookSignal,
  type WebhookSignalLeg,
} from "./webhookSignalGate";

// webhook 交易闸（ADR-0305 §6，SIGLA-2445）：SIGLA-2430 场景压测全量 + 规范化边界。

const PROTECTION = "3";

function perp(
  coin: string,
  direction: WebhookSignalLeg["direction"],
  options: { readonly reduceOnly?: boolean; readonly markPx?: string | null } = {},
): WebhookSignalLeg {
  return {
    symbols: [coin],
    direction,
    reduceOnly: options.reduceOnly ?? false,
    markPx: options.markPx === undefined ? "97100" : options.markPx,
  };
}

describe("normalizeSignalTicker", () => {
  it.each([
    ["BINANCE:BTCUSDT.P", "BTC"],
    ["BYBIT:ETHUSDT", "ETH"],
    ["BTC-PERP", "BTC"],
    ["BTCPERP", "BTC"],
    ["BTCUSD_PERP", "BTC"],
    ["SOL/USDC", "SOL"],
    ["eth", "ETH"],
    ["kPEPE", "KPEPE"],
    ["xyz:TSLA", "TSLA"],
    ["BINANCE:1000PEPEUSDT.P", "1000PEPE"],
  ])("%s → %s", (ticker, expected) => {
    expect(normalizeSignalTicker(ticker)).toBe(expected);
  });

  it.each(["USDT", "BINANCE:", "@107", "BTC.USDT:X/Y"])("规范化不出：%s → null", (ticker) => {
    expect(normalizeSignalTicker(ticker)).toBeNull();
  });
});

describe("webhookSignalCheck（SIGLA-2430 场景压测）", () => {
  it("TradingView BINANCE:BTCUSDT.P buy @97000，mark 97100，模型开 BTC 多 ⇒ 三条全过（偏离 0.10%）", () => {
    expect(
      webhookSignalCheck(
        "hl",
        { ticker: "BINANCE:BTCUSDT.P", action: "buy", price: "97000" },
        [perp("BTC", "buy")],
        PROTECTION,
      ),
    ).toEqual({ reasons: [], deviationPct: "0.10" });
  });

  it("同一来件，模型下了 ETH 空 ⇒ 方向、标的都不一致", () => {
    expect(
      webhookSignalCheck(
        "hl",
        { ticker: "BINANCE:BTCUSDT.P", action: "buy", price: "97000" },
        [perp("ETH", "sell", { markPx: "97100" })],
        PROTECTION,
      ).reasons,
    ).toEqual(["webhook_action_mismatch", "webhook_ticker_mismatch"]);
  });

  it("信号价 50000，mark 97100 ⇒ 偏离 48.51% 超价格保护", () => {
    const check = webhookSignalCheck(
      "hl",
      { ticker: "BTCUSDT", action: "buy", price: "50000" },
      [perp("BTC", "buy")],
      PROTECTION,
    );
    expect(check).toEqual({ reasons: ["webhook_price_deviation"], deviationPct: "48.51" });
  });

  it("close 下 reduce-only 卖单平多 ⇒ 放行；顺手开空那笔不是只减仓 ⇒ 方向不一致", () => {
    const signal = { ticker: "BTC", action: "close" } as const;
    expect(
      webhookSignalCheck("hl", signal, [perp("BTC", "sell", { reduceOnly: true })], PROTECTION)
        .reasons,
    ).toEqual([]);
    expect(
      webhookSignalCheck(
        "hl",
        signal,
        [perp("BTC", "sell", { reduceOnly: true }), perp("BTC", "sell")],
        PROTECTION,
      ).reasons,
    ).toEqual(["webhook_action_mismatch"]);
  });

  it("反手（平多 + 开空）两笔都是卖向 ⇒ sell 下放行", () => {
    expect(
      webhookSignalCheck(
        "hl",
        { ticker: "BTC", action: "sell" },
        [perp("BTC", "sell", { reduceOnly: true }), perp("BTC", "sell")],
        PROTECTION,
      ).reasons,
    ).toEqual([]);
  });

  it("buy ⇒ 平空（买向 reduce-only）也算买向", () => {
    expect(
      webhookSignalCheck(
        "hl",
        { action: "buy" },
        [perp("BTC", "buy", { reduceOnly: true })],
        PROTECTION,
      ).reasons,
    ).toEqual([]);
  });

  it("千倍币：kPEPE 认 PEPE / KPEPE / 1000PEPE（带交易所前缀与合约后缀）", () => {
    for (const ticker of ["PEPEUSDT", "kPEPE", "BINANCE:1000PEPEUSDT.P", "kpepe"]) {
      expect(
        webhookSignalCheck(
          "hl",
          { ticker, action: "buy" },
          [perp("kPEPE", "buy", { markPx: null })],
          PROTECTION,
        ).reasons,
      ).toEqual([]);
    }
    expect(
      webhookSignalCheck(
        "hl",
        { ticker: "SHIBUSDT", action: "buy" },
        [perp("kPEPE", "buy", { markPx: null })],
        PROTECTION,
      ).reasons,
    ).toEqual(["webhook_ticker_mismatch"]);
  });

  it("没有 action ⇒ 需审批（无从判方向）", () => {
    expect(
      webhookSignalCheck("hl", { ticker: "BTC" }, [perp("BTC", "buy")], PROTECTION).reasons,
    ).toEqual(["webhook_action_missing"]);
  });

  it("ticker 规范化不出 ⇒ 标的不一致", () => {
    expect(
      webhookSignalCheck("hl", { ticker: "USDT", action: "buy" }, [perp("BTC", "buy")], PROTECTION)
        .reasons,
    ).toEqual(["webhook_ticker_mismatch"]);
  });

  it("spot：BASE/USDC 标签与基础币都能对上；HIP-3 dex:COIN 去前缀", () => {
    const spot: WebhookSignalLeg = {
      symbols: ["@107", "HYPE/USDC", "HYPE"],
      direction: "buy",
      reduceOnly: false,
      markPx: "40",
    };
    expect(
      webhookSignalCheck("hl", { ticker: "HYPEUSDT", action: "buy" }, [spot], PROTECTION).reasons,
    ).toEqual([]);
    expect(
      webhookSignalCheck(
        "hl",
        { ticker: "NASDAQ:TSLA", action: "buy" },
        [perp("xyz:TSLA", "buy")],
        PROTECTION,
      ).reasons,
    ).toEqual([]);
  });

  it("撤单没有方向：close 下放行、buy 下转人审；没读 mark 不量偏离", () => {
    const cancel: WebhookSignalLeg = {
      symbols: ["BTC"],
      direction: null,
      reduceOnly: true,
      markPx: null,
    };
    expect(webhookSignalCheck("hl", { action: "close", price: "1" }, [cancel], PROTECTION)).toEqual(
      { reasons: [], deviationPct: null },
    );
    expect(webhookSignalCheck("hl", { action: "buy" }, [cancel], PROTECTION).reasons).toEqual([
      "webhook_action_mismatch",
    ]);
  });

  it("没有可比的写（规则未定义的写）⇒ fail-closed", () => {
    expect(
      webhookSignalCheck("hl", { ticker: "BTC", action: "buy" }, [], PROTECTION).reasons,
    ).toEqual(["webhook_action_mismatch", "webhook_ticker_mismatch"]);
  });

  it("偏离恰在价格保护上不算超（> 才降级）", () => {
    expect(
      webhookSignalCheck(
        "hl",
        { action: "buy", price: "103" },
        [perp("BTC", "buy", { markPx: "100" })],
        PROTECTION,
      ),
    ).toEqual({ reasons: [], deviationPct: "3.00" });
  });

  it("非 HL venue ⇒ 一律人审", () => {
    expect(
      webhookSignalCheck("polymarket", { action: "buy" }, [perp("BTC", "buy")], PROTECTION),
    ).toEqual({ reasons: ["webhook_venue_unsupported"], deviationPct: null });
  });
});

describe("withWebhookSignal", () => {
  it("放行降为需审批；需审批追加去重；拒绝原样", () => {
    expect(withWebhookSignal({ verdict: "allow", reasons: [] }, [])).toEqual({
      verdict: "allow",
      reasons: [],
    });
    expect(
      withWebhookSignal({ verdict: "allow", reasons: [] }, ["webhook_price_deviation"]),
    ).toEqual({ verdict: "needs_approval", reasons: ["webhook_price_deviation"] });
    expect(
      withWebhookSignal(
        { verdict: "needs_approval", reasons: ["routine_not_opted_in", "webhook_price_deviation"] },
        ["webhook_price_deviation", "webhook_ticker_mismatch"],
      ),
    ).toEqual({
      verdict: "needs_approval",
      reasons: ["routine_not_opted_in", "webhook_price_deviation", "webhook_ticker_mismatch"],
    });
    expect(
      withWebhookSignal({ verdict: "deny", reasons: ["kill_switch"] }, ["webhook_action_missing"]),
    ).toEqual({ verdict: "deny", reasons: ["kill_switch"] });
  });
});
