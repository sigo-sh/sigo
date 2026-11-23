/**
 * SIGLA-66 —— 预估强平价按「下单后净持仓」算（ADR-0101）。
 *
 * 场景锚在票面复现上：ETH 已有 short 0.1、mark 1880、cross、20x、maxLeverage 25（mmr = 0.02）。
 * 账户 `crossMarginSummary.accountValue − crossMaintenanceMarginUsed = 9.52`。
 *   liveAccountValue = 9.52 + mm(现有仓 0.1 @1880 = 188 → 3.76) = 13.28
 * 三种变化方式各自的净仓：反向减仓 / 反向翻转 / 同向加仓。
 */
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { AccountSummary } from "../../domain/entities/AccountSummary";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import { MarginService } from "./MarginService";

const ADDR = "0x1111111111111111111111111111111111111111" as unknown as Address;
const MARK = "1880";

function ethMarket(): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
}

/** 分离账户：crossAccountValue 13.28 − crossMaintenanceMarginUsed 3.76 = 9.52 可用抵押。 */
function account(positions: ReadonlyArray<Position>): AccountSummary {
  return new AccountSummary({
    address: ADDR,
    accountValue: "13.28",
    totalMarginUsed: "9.4",
    withdrawable: "0",
    positions,
    crossAccountValue: "13.28",
    maintenanceMarginUsed: "3.76",
  });
}

/**
 * 中性盘口：两侧首档就是成交参考价、深度足够 ⇒ walk 出的 clearing price = 参考价，
 * 把本组断言隔离在净仓 / 锚点轴上（walk 自身的四种形态见 BookWalkCalculator.test.ts
 * 与 MarginService.bookWalk.test.ts）。无盘口时强平价恒 null，故这里必须给一个（SIGLA-97）。
 */
function bookAt(px: string) {
  const level = [{ px, sz: "1000" }];
  return { bids: level, asks: level };
}

function shortEth(size = "-0.1", marginMode: "cross" | "isolated" = "cross"): Position {
  return new Position({
    coin: "ETH",
    signedSize: size,
    entryPrice: MARK,
    leverage: 20,
    marginMode,
    ...(marginMode === "isolated" ? { isolatedRawUsd: "197.4" } : {}),
  });
}

function estimate(args: {
  readonly side: "long" | "short";
  readonly size: string;
  readonly position?: Position;
  readonly reduceOnly?: boolean;
  readonly marginMode?: "cross" | "isolated";
}) {
  const position = args.position;
  const marginMode = args.marginMode ?? "cross";
  return MarginService.estimateForOrder({
    market: ethMarket(),
    side: args.side,
    size: args.size,
    price: MARK,
    book: bookAt(MARK),
    markPrice: MARK,
    leverage: 20,
    marginMode,
    accountMode: "dexAbstraction",
    account: account(position ? [position] : []),
    ...(position ? { position } : {}),
    ...(args.reduceOnly !== undefined ? { reduceOnly: args.reduceOnly } : {}),
  });
}

describe("estimateForOrder — 下单后净持仓（SIGLA-66）", () => {
  it("反向全额减仓：净仓归 0 → liquidationPrice = null（UI 印 N/A）", () => {
    // 票面复现：持有 short 0.1，buy 0.1。官方 N/A；修复前我们印 1,823.2（当成全新多头）。
    const est = estimate({ side: "long", size: "0.1", position: shortEth() });
    expect(est.netSignedSize.toFixed()).toBe("0");
    expect(est.liquidationPrice).toBeNull();
  });

  it("反向部分减仓：净仓仍是 short，方向不翻、绝对值变小", () => {
    // short 0.1 + buy 0.04 → net = -0.06；ntl = 1880×0.06 = 112.8
    // av = max(13.28, 112.8/20 = 5.64) = 13.28；mm = 112.8×0.02 = 2.256
    // liq = 1880 + (13.28 − 2.256)/0.06/1.02 = 2060.13…
    const est = estimate({ side: "long", size: "0.04", position: shortEth() });
    expect(est.netSignedSize.toFixed()).toBe("-0.06");
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("2060.13");
  });

  it("反向超量 → 翻转成 long，强平价落在 mark 下方", () => {
    // short 0.1 + buy 0.3 → net = +0.2；ntl = 376；av = max(13.28, 376/20 = 18.8) = 18.8；mm = 7.52
    // denom = 1 − 0.02 = 0.98 → liq = 1880 − (18.8 − 7.52)/0.2/0.98 = 1822.45…
    const est = estimate({ side: "long", size: "0.3", position: shortEth() });
    expect(est.netSignedSize.toFixed()).toBe("0.2");
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("1822.45");
    expect(est.liquidationPrice?.isLessThan(MARK)).toBe(true);
  });

  it("同向加仓：净仓 0.2 而不是本单 0.1——票面「卖侧一致 ✅」是初始保证金地板造的假绿", () => {
    // 净仓 -0.2：av = max(13.28, 18.8) = 18.8（地板 binding）→ liq = 1935.29
    const merged = estimate({ side: "short", size: "0.1", position: shortEth() });
    expect(merged.netSignedSize.toFixed()).toBe("-0.2");
    expect(merged.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("1935.29");

    // 同一账户下把净仓错当成 0.1（= 修复前的口径）：地板未 binding，答案不同。
    const asNewPosition = estimate({ side: "short", size: "0.1" });
    expect(asNewPosition.netSignedSize.toFixed()).toBe("-0.1");
    expect(asNewPosition.liquidationPrice?.decimalPlaces(2).toFixed()).not.toBe("1935.29");
  });

  it("无持仓：净仓 = 本单，行为与「全新仓」一致（回归保护）", () => {
    const est = estimate({ side: "short", size: "0.2" });
    expect(est.netSignedSize.toFixed()).toBe("-0.2");
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("1935.29");
  });

  it("reduce-only：反向 size 钳到 |szi|，超量不再翻转", () => {
    const est = estimate({ side: "long", size: "5", position: shortEth(), reduceOnly: true });
    expect(est.netSignedSize.toFixed()).toBe("0");
    expect(est.liquidationPrice).toBeNull();
  });

  it("reduce-only + 同向：有效 size 归零，估算 = 现有仓", () => {
    const reduceOnly = estimate({
      side: "short",
      size: "0.3",
      position: shortEth(),
      reduceOnly: true,
    });
    expect(reduceOnly.netSignedSize.toFixed()).toBe("-0.1");
    // 现有仓 0.1：av = max(13.28, 188/20 = 9.4) = 13.28；mm = 3.76 → liq = 1880 + 9.52/0.1/1.02
    expect(reduceOnly.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("1973.33");
  });

  it("锚点恒 markPx：限价挂在主动侧不顶替 mark", () => {
    // buy 限价 1900 高于 mark（主动侧，会立刻吃单）→ 锚点仍是 1880。
    const aggressive = MarginService.estimateForOrder({
      market: ethMarket(),
      side: "long",
      size: "0.2",
      price: "1900",
      book: bookAt("1900"),
      markPrice: MARK,
      limitPrice: "1900",
      leverage: 20,
      marginMode: "cross",
      accountMode: "dexAbstraction",
      account: account([]),
    });
    // 被动侧：buy 限价 1860 低于 mark → 锚点顶替为 1860。
    const passive = MarginService.estimateForOrder({
      market: ethMarket(),
      side: "long",
      size: "0.2",
      price: "1860",
      book: bookAt("1860"),
      markPrice: MARK,
      limitPrice: "1860",
      leverage: 20,
      marginMode: "cross",
      accountMode: "dexAbstraction",
      account: account([]),
    });
    // ntl 用成交参考价：主动 1900×0.2 = 380、被动 1860×0.2 = 372
    // 主动：av = max(13.28, 19) = 19、mm = 7.6 → liq = 1880 − (19 − 7.6)/0.2/0.98 = 1821.83…
    expect(aggressive.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("1821.84");
    // 被动：av = max(13.28, 18.6) = 18.6、mm = 7.44 → liq = 1860 − (18.6 − 7.44)/0.2/0.98 = 1803.06…
    expect(passive.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("1803.06");
  });

  it("限价为空 / ≤ 0（用户正在输入）不当作被动侧，锚点不被顶成 0", () => {
    const est = MarginService.estimateForOrder({
      market: ethMarket(),
      side: "long",
      size: "0.2",
      price: MARK,
      book: bookAt(MARK),
      markPrice: MARK,
      limitPrice: "",
      leverage: 20,
      marginMode: "cross",
      accountMode: "dexAbstraction",
      account: account([]),
    });
    // 锚点仍是 1880：av = max(13.28, 18.8) = 18.8、mm = 7.52 → liq = 1880 − 11.28/0.2/0.98
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("1822.45");
  });

  it("unified 账户：抵押取 HL 服务端 tokenToAvailableAfterMaintenance，不用 spotUsdcTotal 冒充", () => {
    // 服务端已扣过维持保证金 → 直接用，不再减 maintenanceMarginUsed；再加回现有仓 mm 3.76。
    const unified = new AccountSummary({
      address: ADDR,
      accountValue: "0",
      totalMarginUsed: "9.4",
      withdrawable: "0",
      positions: [shortEth()],
      spotUsdcTotal: "500",
      maintenanceMarginUsed: "3.76",
      availableAfterMaintenance: "9.52",
    });
    const est = MarginService.estimateForOrder({
      market: ethMarket(),
      side: "short",
      size: "0.1",
      price: MARK,
      book: bookAt(MARK),
      markPrice: MARK,
      leverage: 20,
      marginMode: "cross",
      accountMode: "unifiedAccount",
      account: unified,
      position: shortEth(),
    });
    expect(est.liveAccountValue.toFixed()).toBe("13.28");
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("1935.29");
  });
});

describe.each(["cross", "isolated"] as const)(
  "estimateForOrder — Cost 按净持仓 IM 变化（%s）",
  (marginMode) => {
    const position = shortEth("-0.1", marginMode);

    it.each([
      { label: "反向部分减仓", side: "long" as const, size: "0.04", expected: "-3.76" },
      { label: "反向翻转且新净仓更小", side: "long" as const, size: "0.15", expected: "-4.7" },
      { label: "同向加仓", side: "short" as const, size: "0.1", expected: "9.4" },
      { label: "反向归零", side: "long" as const, size: "0.1", expected: "-9.4" },
    ])("$label → initialMarginDelta = $expected", ({ side, size, expected }) => {
      const est = estimate({ side, size, position, marginMode });

      expect(est.initialMarginDelta.toFixed()).toBe(expected);
    });

    it("reduce-only 超量按有效 size 钳到持仓量，释放全部 IM", () => {
      const est = estimate({
        side: "long",
        size: "5",
        position,
        reduceOnly: true,
        marginMode,
      });

      expect(est.initialMarginDelta.toFixed()).toBe("-9.4");
    });

    it("reduce-only 同向单有效 size 为 0，Cost 变化为 0", () => {
      const est = estimate({
        side: "short",
        size: "0.1",
        position,
        reduceOnly: true,
        marginMode,
      });

      expect(est.initialMarginDelta.toFixed()).toBe("0");
    });
  },
);

describe("estimateForOrder — isolated 现金腿推演（ADR-0101 决策 5）", () => {
  const isolatedMarket = ethMarket();

  /** 逐仓 short 0.1 @1880、20x：IM = 9.4；rawUsd = 保证金 + 名义 = 9.4 + 188 = 197.4。 */
  function isolatedShort(): Position {
    return new Position({
      coin: "ETH",
      signedSize: "-0.1",
      entryPrice: MARK,
      leverage: 20,
      marginMode: "isolated",
      isolatedRawUsd: "197.4",
    });
  }

  it("同向加仓：现金腿加本单 IM，净仓 = 0.2", () => {
    const est = MarginService.estimateForOrder({
      market: isolatedMarket,
      side: "short",
      size: "0.1",
      price: MARK,
      book: bookAt(MARK),
      markPrice: MARK,
      leverage: 20,
      marginMode: "isolated",
      position: isolatedShort(),
    });
    // cash = 197.4 + |1880×(−0.1)|/20 − 1880×(−0.1) = 197.4 + 9.4 + 188 = 394.8
    // liveAccountValue = (−0.2)×1880 + 394.8 = 18.8
    expect(est.liveAccountValue.toFixed()).toBe("18.8");
    // av = max(18.8, 376/20 = 18.8) = 18.8；mm = 7.52 → liq = 1880 + 11.28/0.2/1.02
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("1935.29");
  });

  it("反向全额平仓：净仓归 0 → 现金腿清零、liq = null", () => {
    const est = MarginService.estimateForOrder({
      market: isolatedMarket,
      side: "long",
      size: "0.1",
      price: MARK,
      book: bookAt(MARK),
      markPrice: MARK,
      leverage: 20,
      marginMode: "isolated",
      position: isolatedShort(),
    });
    expect(est.liveAccountValue.toFixed()).toBe("0");
    expect(est.liquidationPrice).toBeNull();
  });

  it("反向部分减仓：按重叠比例释放保证金（释放额含未实现盈亏）", () => {
    // mark 跌到 1800（short 浮盈 8）：逐仓净值 = rawUsd + mark×szi = 197.4 − 180 = 17.4
    // buy 0.05（重叠 0.05 / |szi| 0.1 = 50%）：cash = 197.4 − 17.4×0.5 − 1800×0.05 = 98.7
    // liveAccountValue = (−0.05)×1800 + 98.7 = 8.7（= 17.4 的一半，浮盈按比例留下）
    const est = MarginService.estimateForOrder({
      market: isolatedMarket,
      side: "long",
      size: "0.05",
      price: "1800",
      book: bookAt("1800"),
      markPrice: "1800",
      leverage: 20,
      marginMode: "isolated",
      position: isolatedShort(),
    });
    expect(est.netSignedSize.toFixed()).toBe("-0.05");
    expect(est.liveAccountValue.toFixed()).toBe("8.7");
  });

  it("反向超量翻转：先释放反向腿，剩余量按同向腿加 IM", () => {
    // buy 0.3 → 平掉 0.1（cash 释放全部逐仓净值 17.4 → 197.4 − 17.4 − 1800×0.1 = 0）
    // 余 0.2 同向：cash = 0 + |1800×0.2|/20 − 1800×0.2 = 18 − 360 = −342
    // liveAccountValue = 0.2×1800 + (−342) = 18
    const est = MarginService.estimateForOrder({
      market: isolatedMarket,
      side: "long",
      size: "0.3",
      price: "1800",
      book: bookAt("1800"),
      markPrice: "1800",
      leverage: 20,
      marginMode: "isolated",
      position: isolatedShort(),
    });
    expect(est.netSignedSize.toFixed()).toBe("0.2");
    expect(est.liveAccountValue.toFixed()).toBe("18");
  });

  it("逐仓已有仓位但 HL 没给 rawUsd → liq = null（不拿 0 顶替现金腿印出错数）", () => {
    const noRawUsd = new Position({
      coin: "ETH",
      signedSize: "-0.1",
      entryPrice: MARK,
      leverage: 20,
      marginMode: "isolated",
    });
    expect(noRawUsd.isolatedRawUsd).toBeNull();

    const est = MarginService.estimateForOrder({
      market: isolatedMarket,
      side: "short",
      size: "0.1",
      price: MARK,
      book: bookAt(MARK),
      markPrice: MARK,
      leverage: 20,
      marginMode: "isolated",
      position: noRawUsd,
    });
    expect(est.netSignedSize.toFixed()).toBe("-0.2");
    expect(est.liquidationPrice).toBeNull();
  });

  it("无持仓的逐仓新仓：liveAccountValue = 本单 IM", () => {
    const est = MarginService.estimateForOrder({
      market: isolatedMarket,
      side: "long",
      size: "1",
      price: "50000",
      book: bookAt("50000"),
      markPrice: "50000",
      leverage: 10,
      marginMode: "isolated",
    });
    expect(est.liveAccountValue.toFixed()).toBe("5000");
    // av = max(5000, 50000/10 = 5000) = 5000；mm = 50000×0.02 = 1000；denom = 0.98
    // liq = 50000 − (5000 − 1000)/1/0.98 = 45918.36…
    expect(est.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("45918.37");
  });
});
