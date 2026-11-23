import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { AccountSummary } from "../../domain/entities/AccountSummary";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import { MarginService } from "./MarginService";

/**
 * 中性盘口：首档即成交参考价、深度足够 ⇒ walk 出的 clearing price = 参考价，
 * 把断言隔离在本组关心的轴上（walk 四形态见 BookWalkCalculator.test.ts）。
 * 无盘口时强平价恒 null（SIGLA-97），所以算强平价的用例必须给一个。
 */
function bookAt(px: string) {
  const level = [{ px, sz: "1000" }];
  return { bids: level, asks: level };
}

/**
 * MarginService — HL worked examples 作 ground truth。
 *
 * 手算例（BTC mark=50000、无持仓 ⇒ 净仓 = 本单，退化成「一笔新仓」）：
 *   - isolated 10x: liveAccountValue = IM = 5000, mm=2500 → liq≈47368.42
 *   - cross (account=10000): liveAccountValue = 10000, mm=2500 → liq≈42105.26
 *
 * 带持仓的净仓合并语义见 `MarginService.netPosition.test.ts`（ADR-0101）。
 */

const ADDR = "0x1111111111111111111111111111111111111111" as unknown as Address;

function btcMarket(maxLeverage = 10): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage,
    onlyIsolated: false,
    isDelisted: false,
  });
}

describe("MarginService.estimateForOrder — 下单前新仓估算", () => {
  it("isolated long 10x：liveAccountValue = IM，liq 与 worked example 一致 (47368.42)", () => {
    const est = MarginService.estimateForOrder({
      market: btcMarket(10),
      side: "long",
      size: "1",
      price: "50000",
      book: bookAt("50000"),
      leverage: 10,
      marginMode: "isolated",
    });
    expect(est.initialMargin.toFixed()).toBe("5000");
    expect(est.maintenanceMarginRate.toFixed()).toBe("0.05");
    expect(est.maintenanceMargin.toFixed()).toBe("2500");
    // 逐仓无持仓：现金腿推演后 liveAccountValue 收敛到本单 IM。
    expect(est.liveAccountValue.toFixed()).toBe("5000");
    expect(est.notional.toFixed()).toBe("50000");
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("47368.42");
  });

  it("isolated short 10x：liq ≈ 52380.95（worked example 一致）", () => {
    const est = MarginService.estimateForOrder({
      market: btcMarket(10),
      side: "short",
      size: "1",
      price: "50000",
      book: bookAt("50000"),
      leverage: 10,
      marginMode: "isolated",
    });
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("52380.95");
  });

  it("cross long：liveAccountValue = accountValue（无持仓则不加回 mm），liq ≈ 42105.26", () => {
    // account 净值 10000，本单 mm = 2500 → ma = 7500
    const account = new AccountSummary({
      address: ADDR,
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [],
    });
    const est = MarginService.estimateForOrder({
      market: btcMarket(10),
      side: "long",
      size: "1",
      price: "50000",
      book: bookAt("50000"),
      leverage: 10,
      marginMode: "cross",
      account,
    });
    expect(est.liveAccountValue.toFixed()).toBe("10000");
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("42105.26");
  });

  it("cross unified：抵押用 equity（spot）而非 perp accountValue", () => {
    // 回归：unified 账户真金在 spot，perp accountValue 仅 10，但 equity = spot 10000 + PnL 0。
    // 若误用 accountValue，ma = 10 − 2500 = −2490 → 强平价严重失真；正确应 = 7500。
    const account = new AccountSummary({
      address: ADDR,
      accountValue: "10",
      totalMarginUsed: "0",
      withdrawable: "0",
      positions: [],
      spotUsdcTotal: "10000",
      totalUnrealizedPnl: "0",
    });
    const est = MarginService.estimateForOrder({
      market: btcMarket(10),
      side: "long",
      size: "1",
      price: "50000",
      book: bookAt("50000"),
      leverage: 10,
      marginMode: "cross",
      account,
    });
    expect(est.liveAccountValue.toFixed()).toBe("10000"); // equity = spot 10000 + PnL 0
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("42105.26");
  });

  it("cross 缺 account → 抵押视作 0，由初始保证金地板兜住（liq 仍可算）", () => {
    const est = MarginService.estimateForOrder({
      market: btcMarket(10),
      side: "long",
      size: "1",
      price: "50000",
      book: bookAt("50000"),
      leverage: 10,
      marginMode: "cross",
    });
    expect(est.liveAccountValue.toFixed()).toBe("0");
    // av = max(0, 50000/10) = 5000（地板 binding）；mm = 2500 → liq = 50000 − 2500/0.95
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("47368.42");
  });

  it("leverage ≤ 0 守卫：IM = 0，不抛错", () => {
    const est = MarginService.estimateForOrder({
      market: btcMarket(10),
      side: "long",
      size: "1",
      price: "50000",
      book: bookAt("50000"),
      leverage: 0,
      marginMode: "isolated",
    });
    expect(est.initialMargin.toFixed()).toBe("0");
  });

  it("NaN / 空串入参安全归 0（不泄漏 NaN）", () => {
    const est = MarginService.estimateForOrder({
      market: btcMarket(10),
      side: "long",
      size: "abc",
      price: "",
      leverage: 10,
      marginMode: "isolated",
    });
    expect(est.notional.toFixed()).toBe("0");
    expect(est.initialMargin.toFixed()).toBe("0");
  });

  it("tiers 覆盖默认单 tier：高 notional 落入低杠杆 tier，mmr 变大", () => {
    // 两段 tier：[0, 50x] / [1,000,000, 10x]；notional=2,000,000 落第二段
    const tiers = [
      { lowerBound: new BigNumber(0), maxLeverage: 50 },
      { lowerBound: new BigNumber(1_000_000), maxLeverage: 10 },
    ];
    const est = MarginService.estimateForOrder({
      market: btcMarket(50),
      side: "long",
      size: "40",
      price: "50000",
      book: bookAt("50000"),
      leverage: 50,
      marginMode: "isolated",
      tiers,
    });
    // notional = 40 × 50000 = 2,000,000；落 tier1（10x）→ mmr_tier = 1/(2×10)=0.05
    // mm = 2,000,000 × 0.05 − deduction；deduction = 1,000,000 × (0.05 − 0.01) = 40,000
    // mm = 100,000 − 40,000 = 60,000
    expect(est.maintenanceMargin.toFixed()).toBe("60000");
  });
});

describe("MarginService.viewForPosition — 已有仓位视图", () => {
  function makeAccount(positions: Position[], accountValue = "12000"): AccountSummary {
    return new AccountSummary({
      address: ADDR,
      accountValue,
      totalMarginUsed: "5000",
      withdrawable: "7000",
      positions,
    });
  }

  it("liq 直接采信 HL 权威 liquidationPx（不重算）", () => {
    const pos = new Position({
      coin: "BTC",
      signedSize: "1",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "isolated",
      liquidationPrice: "47368.42",
    });
    const view = MarginService.viewForPosition({
      position: pos,
      market: btcMarket(10),
      account: makeAccount([pos]),
      markPrice: "51000",
    });
    expect(view.liquidationPrice?.toFixed()).toBe("47368.42");
  });

  it("liquidationPx 缺失 → liq 为 null（HL 未就绪，不臆造）", () => {
    const pos = new Position({
      coin: "BTC",
      signedSize: "1",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "isolated",
    });
    const view = MarginService.viewForPosition({
      position: pos,
      market: btcMarket(10),
      account: makeAccount([pos]),
      markPrice: "51000",
    });
    expect(view.liquidationPrice).toBeNull();
  });

  it("unrealized PnL：long mark>entry → 正；short 同价 → 负", () => {
    const longPos = new Position({
      coin: "BTC",
      signedSize: "1",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    const longView = MarginService.viewForPosition({
      position: longPos,
      market: btcMarket(10),
      account: makeAccount([longPos]),
      markPrice: "51000",
    });
    expect(longView.unrealizedPnL.toFixed()).toBe("1000");

    const shortPos = new Position({
      coin: "BTC",
      signedSize: "-1",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    const shortView = MarginService.viewForPosition({
      position: shortPos,
      market: btcMarket(10),
      account: makeAccount([shortPos]),
      markPrice: "51000",
    });
    expect(shortView.unrealizedPnL.toFixed()).toBe("-1000");
  });

  it("ROE = uPnL ÷ IM（long +1000 / IM 5000 = 0.2）", () => {
    const pos = new Position({
      coin: "BTC",
      signedSize: "1",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    const view = MarginService.viewForPosition({
      position: pos,
      market: btcMarket(10),
      account: makeAccount([pos]),
      markPrice: "51000",
    });
    expect(view.initialMargin.toFixed()).toBe("5000");
    expect(view.returnOnEquity.toFixed()).toBe("0.2");
  });

  it("marginRatio = accountValue ÷ maintenanceMargin（mark notional 口径）", () => {
    // mark=50000, size=1 → notional=50000；mmr=0.05 → mm=2500
    // accountValue=12000 → marginRatio = 12000/2500 = 4.8
    const pos = new Position({
      coin: "BTC",
      signedSize: "1",
      entryPrice: "49000",
      leverage: 10,
      marginMode: "cross",
    });
    const view = MarginService.viewForPosition({
      position: pos,
      market: btcMarket(10),
      account: makeAccount([pos], "12000"),
      markPrice: "50000",
    });
    expect(view.maintenanceMargin.toFixed()).toBe("2500");
    expect(view.marginRatio.toFixed()).toBe("4.8");
  });

  it("flat 仓位：notional / mm = 0，不抛错", () => {
    const pos = new Position({
      coin: "BTC",
      signedSize: "0",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    const view = MarginService.viewForPosition({
      position: pos,
      market: btcMarket(10),
      account: makeAccount([pos]),
      markPrice: "51000",
    });
    expect(view.notional.toFixed()).toBe("0");
    expect(view.maintenanceMargin.toFixed()).toBe("0");
  });
});

describe("MarginService.maxReducibleMargin — 逐仓可减保证金上限", () => {
  function isoPos(marginUsed: string): Position {
    return new Position({
      coin: "BTC",
      signedSize: "1",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "isolated",
      liquidationPrice: "47368.42",
      marginUsed,
    });
  }

  it("高杠杆 coin：10% notional 地板 binds（mm < 10%）", () => {
    // maxLev=10 → mm=notional/(2×10)=2500（5%）< 10%=5000 → floor=5000
    const r = MarginService.maxReducibleMargin({
      position: isoPos("8000"),
      market: btcMarket(10),
      markPrice: "50000",
    });
    expect(r.toFixed()).toBe("3000"); // 8000 − 5000
  });

  it("低杠杆 coin：维持保证金地板 binds（mm > 10%）", () => {
    // maxLev=2 → mm=notional/(2×2)=12500（25%）> 10%=5000 → floor=12500
    const r = MarginService.maxReducibleMargin({
      position: isoPos("20000"),
      market: btcMarket(2),
      markPrice: "50000",
    });
    expect(r.toFixed()).toBe("7500"); // 20000 − 12500
  });

  it("HL testnet 实测对账：ETH marginUsed 103.45 / notional 51.14 → ≈ 98.33（10% binds）", () => {
    // 复刻实测仓：size 0.0302 × mark 1693.5 = notional 51.1437；maxLev 25 → mm=1.0229 < 10%=5.1144
    const pos = new Position({
      coin: "ETH",
      signedSize: "0.0302",
      entryPrice: "1655.6",
      leverage: 20,
      marginMode: "isolated",
      marginUsed: "103.45",
    });
    const r = MarginService.maxReducibleMargin({
      position: pos,
      market: new PerpMarket({
        coin: "ETH",
        assetIndex: 1,
        szDecimals: 4,
        maxLeverage: 25,
        onlyIsolated: false,
        isDelisted: false,
      }),
      markPrice: "1693.5",
    });
    // 103.45 − 0.10×51.1437 = 98.33563（HL UI 2dp 截断显示 98.33）
    expect(r.decimalPlaces(2).toFixed()).toBe("98.34");
  });

  it("marginUsed < floor → 钳 0（不返负）", () => {
    const r = MarginService.maxReducibleMargin({
      position: isoPos("3000"),
      market: btcMarket(10),
      markPrice: "50000",
    });
    expect(r.toFixed()).toBe("0"); // 3000 − 5000 < 0 → 0
  });
});

describe("MarginService.previewIsolatedMarginAdjustment — 加/减保证金 live 预览", () => {
  function isoPos(opts: { marginUsed: string; liq?: string }): Position {
    return new Position({
      coin: "BTC",
      signedSize: "1",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "isolated",
      marginUsed: opts.marginUsed,
      liquidationPrice: opts.liq,
    });
  }

  it("加保证金：newMargin=marginUsed+Δ，newLiq=HL liq + 公式位移（first-tier 与公式自洽）", () => {
    // marginUsed=5000, mm=2500 → liqAt(5000)=50000−2500/0.95=47368.42（= HL 锚点）
    // +2500 → liqAt(7500)=50000−5000/0.95=44736.84，位移−2631.58 → 47368.42−2631.58=44736.84
    const p = MarginService.previewIsolatedMarginAdjustment({
      position: isoPos({ marginUsed: "5000", liq: "47368.42" }),
      market: btcMarket(10),
      markPrice: "50000",
      deltaMargin: "2500",
    });
    expect(p.newMargin.toFixed()).toBe("7500");
    expect(p.newLiquidationPrice.decimalPlaces(2).toFixed()).toBe("44736.84");
  });

  it("减保证金：减到维持保证金（ma=0）→ newLiq 回到 entry/mark 50000", () => {
    const p = MarginService.previewIsolatedMarginAdjustment({
      position: isoPos({ marginUsed: "5000", liq: "47368.42" }),
      market: btcMarket(10),
      markPrice: "50000",
      deltaMargin: "-2500",
    });
    expect(p.newMargin.toFixed()).toBe("2500");
    expect(p.newLiquidationPrice.decimalPlaces(2).toFixed()).toBe("50000");
  });

  it("锚定 HL liq 而非纯重算：HL liq=47000（与公式 47368.42 有差）时位移叠到 47000", () => {
    const p = MarginService.previewIsolatedMarginAdjustment({
      position: isoPos({ marginUsed: "5000", liq: "47000" }),
      market: btcMarket(10),
      markPrice: "50000",
      deltaMargin: "2500",
    });
    // 位移 −2631.58（公式增量，与锚点无关）→ 47000−2631.58=44368.42
    expect(p.newLiquidationPrice.decimalPlaces(2).toFixed()).toBe("44368.42");
  });

  it("HL liq 为 null（超额保证金不可清算仓）→ 回退纯公式绝对值", () => {
    const p = MarginService.previewIsolatedMarginAdjustment({
      position: isoPos({ marginUsed: "5000" }), // liq 省略 → null
      market: btcMarket(10),
      markPrice: "50000",
      deltaMargin: "2500",
    });
    expect(p.newLiquidationPrice.decimalPlaces(2).toFixed()).toBe("44736.84");
  });

  it("减保证金超额 → newMargin 钳 0（不返负）", () => {
    const p = MarginService.previewIsolatedMarginAdjustment({
      position: isoPos({ marginUsed: "5000", liq: "47368.42" }),
      market: btcMarket(10),
      markPrice: "50000",
      deltaMargin: "-10000",
    });
    expect(p.newMargin.toFixed()).toBe("0");
  });
});
