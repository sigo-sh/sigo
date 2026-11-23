import { describe, expect, it } from "vitest";

import { TRIGGER_MARKET_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { PerpMarket } from "../entities/PerpMarket";
import { computeTriggerLimitPrice } from "./triggerOrder";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const solMarket = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

describe("computeTriggerLimitPrice", () => {
  // 官方 wire 对拍（SIGLA-1098，2026-10-07 testnet SOL，官方 Max slippage 3% / 8% 两档系数不变）：
  // Stop Market Sell 100→90 / Buy 140→154；Take Market Sell 140→126 / Buy 100→110。
  it.each([
    { type: "Stop Market Sell", side: "sell", trigger: "100", p: "90" },
    { type: "Stop Market Buy", side: "buy", trigger: "140", p: "154" },
    { type: "Take Market Sell", side: "sell", trigger: "140", p: "126" },
    { type: "Take Market Buy", side: "buy", trigger: "100", p: "110" },
  ] as const)("官方 wire：$type trigger $trigger → p $p（固定 10%）", ({ side, trigger, p }) => {
    expect(
      computeTriggerLimitPrice(solMarket, side, trigger, TRIGGER_MARKET_MAX_SLIPPAGE_BPS),
    ).toBe(p);
  });

  it("buy → triggerPx×(1+slip)，基准是触发价（1800×1.10=1980）", () => {
    expect(computeTriggerLimitPrice(market, "buy", "1800", TRIGGER_MARKET_MAX_SLIPPAGE_BPS)).toBe(
      "1980",
    );
  });

  it("sell → triggerPx×(1-slip)（1700×0.90=1530）", () => {
    expect(computeTriggerLimitPrice(market, "sell", "1700", TRIGGER_MARKET_MAX_SLIPPAGE_BPS)).toBe(
      "1530",
    );
  });

  // 方向锁（ADR-0134 决策 1）。⚠️ 这里的 side 是**保护限价自己成交的方向**，
  // 由调用方按该单语义传入：独立条件单 = 主单方向；依附 TP/SL / 持仓 TP/SL = 退出方向
  // （与主单相反，见 OrderSubmission 的 buildAttachedTpsl）。
  it("方向锁：保护限价不是合法 tick 时，buy 向下取（不比意图贵）", () => {
    // 1801.3 × 1.10 = 1981.43，ETH 5 sig figs 只留 1 位小数
    expect(computeTriggerLimitPrice(market, "buy", "1801.3", TRIGGER_MARKET_MAX_SLIPPAGE_BPS)).toBe(
      "1981.4",
    );
  });

  it("方向锁：保护限价不是合法 tick 时，sell 向上取（不比意图便宜）", () => {
    // 1801.3 × 0.90 = 1621.17
    expect(
      computeTriggerLimitPrice(market, "sell", "1801.3", TRIGGER_MARKET_MAX_SLIPPAGE_BPS),
    ).toBe("1621.2");
  });

  it("空/NaN triggerPx 守卫（safeBN）→ '0'，不产出 'NaN'", () => {
    expect(computeTriggerLimitPrice(market, "buy", "", TRIGGER_MARKET_MAX_SLIPPAGE_BPS)).toBe("0");
  });
});
