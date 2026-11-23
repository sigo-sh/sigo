/**
 * 真实 margin tiers 通电流测试（SIGLA-98）：HL `meta` 响应 → PerpsInfoRepository → PerpMarket
 * → MarginService 维持保证金。判官 = 官方前端 `buildTiers` 反混淆伪码（ADR-0101）：
 *
 * ```
 * table = marginTableId <= 50 ? { marginTiers: [{ lowerBound: 0, maxLeverage: marginTableId }] }
 *                             : meta.marginTables[marginTableId - 50]?.[1]
 * deduction(0) = 0
 * deduction(n) = deduction(n-1) + lowerBound(n) × (1/(2×maxLev(n)) − 1/(2×maxLev(n-1)))
 * mm = notional × 1/(2×maxLev(tier)) − deduction(tier)
 * ```
 *
 * fixture 是 testnet `/info {"type":"meta"}` 真实快照裁剪（2026-08-17 抓）。
 */
import type { InfoClient } from "@nktkas/hyperliquid";
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { MarginService } from "../application/margin/MarginService";
import { AccountSummary } from "../domain/entities/AccountSummary";
import { PerpMarket } from "../domain/entities/PerpMarket";
import { Position } from "../domain/entities/Position";
import { PerpsInfoRepository } from "./PerpsInfoRepository";

/** testnet `meta` 真实快照裁剪：BTC(54,40x) / ETH(53,25x) / SOL(10 → ≤50 退化档)。 */
const META_FIXTURE = {
  universe: [
    { szDecimals: 2, name: "SOL", maxLeverage: 10, marginTableId: 10 },
    { szDecimals: 4, name: "ETH", maxLeverage: 25, marginTableId: 53 },
    { szDecimals: 5, name: "BTC", maxLeverage: 40, marginTableId: 54 },
  ],
  marginTables: [
    [50, { description: "", marginTiers: [{ lowerBound: "0.0", maxLeverage: 50 }] }],
    [
      51,
      {
        description: "test 50x",
        marginTiers: [
          { lowerBound: "0.0", maxLeverage: 50 },
          { lowerBound: "10000.0", maxLeverage: 20 },
          { lowerBound: "100000.0", maxLeverage: 5 },
        ],
      },
    ],
    [
      52,
      {
        description: "tiered 10x",
        marginTiers: [
          { lowerBound: "0.0", maxLeverage: 10 },
          { lowerBound: "20000.0", maxLeverage: 5 },
          { lowerBound: "100000.0", maxLeverage: 3 },
        ],
      },
    ],
    [
      53,
      {
        description: "tiered 25x",
        marginTiers: [
          { lowerBound: "0.0", maxLeverage: 25 },
          { lowerBound: "20000.0", maxLeverage: 10 },
          { lowerBound: "50000.0", maxLeverage: 5 },
        ],
      },
    ],
    [
      54,
      {
        description: "tiered 40x",
        marginTiers: [
          { lowerBound: "0.0", maxLeverage: 40 },
          { lowerBound: "10000.0", maxLeverage: 25 },
          { lowerBound: "50000.0", maxLeverage: 10 },
        ],
      },
    ],
    [
      55,
      {
        description: "tiered 10x (2)",
        marginTiers: [
          { lowerBound: "0.0", maxLeverage: 10 },
          { lowerBound: "10000.0", maxLeverage: 5 },
        ],
      },
    ],
  ],
  collateralToken: 0,
};

function repo(): PerpsInfoRepository {
  // multiverse 取数（ADR-0107）：主 DEX 是 `allPerpMetas`/`perpDexs` 的 index 0，
  // marginTables 与旧 `meta` 响应同形（实测 testnet allPerpMetas[0] 同带该字段）。
  return new PerpsInfoRepository({
    allPerpMetas: async () => [META_FIXTURE],
    perpDexs: async () => [null],
  } as unknown as InfoClient);
}

const account = new AccountSummary({
  address: "0x0000000000000000000000000000000000000001",
  accountValue: 100000,
  totalMarginUsed: 0,
  withdrawable: 100000,
  positions: [],
});

describe("SIGLA-98 真实 margin tiers 通电", () => {
  it("BTC（marginTableId 54，三档）60k notional 的维持保证金走 tier 递推", async () => {
    const markets = (await repo().getPerpDexMultiverse()).markets;
    const market = markets.find((m) => m.coin === "BTC");
    expect(market).toBeDefined();
    if (market === undefined) return;

    // 60k notional 落第三档（lowerBound 50000 / 10x）：60000 × 1/20 − 1575 = 1425
    // （单 tier 退化会算成 60000 × 1/80 = 750）
    const view = MarginService.viewForPosition({
      position: new Position({
        coin: "BTC",
        signedSize: 1,
        entryPrice: 60000,
        leverage: 40,
        marginMode: "cross",
      }),
      market,
      account,
      markPrice: 60000,
    });
    expect(view.maintenanceMargin.toFixed()).toBe(new BigNumber(1425).toFixed());
  });

  it("ETH（marginTableId 53，三档）60k notional → 6000 − 3100 = 2900", async () => {
    const markets = (await repo().getPerpDexMultiverse()).markets;
    const market = markets.find((m) => m.coin === "ETH");
    if (market === undefined) throw new Error("ETH market missing");

    const view = MarginService.viewForPosition({
      position: new Position({
        coin: "ETH",
        signedSize: 20,
        entryPrice: 3000,
        leverage: 25,
        marginMode: "cross",
      }),
      market,
      account,
      markPrice: 3000,
    });
    expect(view.maintenanceMargin.toFixed()).toBe("2900");
  });

  it("SOL（marginTableId 10 ≤ 50）走退化分支：单档 10x → 60000 × 1/20 = 3000", async () => {
    const markets = (await repo().getPerpDexMultiverse()).markets;
    const market = markets.find((m) => m.coin === "SOL");
    if (market === undefined) throw new Error("SOL market missing");

    expect(market.marginTiers).toEqual([{ lowerBound: new BigNumber(0), maxLeverage: 10 }]);
    const view = MarginService.viewForPosition({
      position: new Position({
        coin: "SOL",
        signedSize: 400,
        entryPrice: 150,
        leverage: 10,
        marginMode: "cross",
      }),
      market,
      account,
      markPrice: 150,
    });
    expect(view.maintenanceMargin.toFixed()).toBe("3000");
  });

  it("预估强平价的 tier 自洽循环吃到真实分档（BTC 1 @ 60k / AV 10k）", async () => {
    const markets = (await repo().getPerpDexMultiverse()).markets;
    const market = markets.find((m) => m.coin === "BTC");
    if (market === undefined) throw new Error("BTC market missing");

    // 单档吃满的盘口 ⇒ walk 的 clearingPx = 60,000，把 tier 这一维单独隔出来看（SIGLA-97 耦合项固定）
    const deepBook = { bids: [{ px: "60000", sz: "5" }], asks: [{ px: "60000", sz: "5" }] };

    const estimate = MarginService.estimateForOrder({
      market,
      side: "long",
      size: 1,
      price: 60000,
      markPrice: 60000,
      midPrice: 60000,
      book: deepBook,
      leverage: 40,
      marginMode: "cross",
      account: new AccountSummary({
        address: "0x0000000000000000000000000000000000000001",
        accountValue: 10000,
        totalMarginUsed: 0,
        withdrawable: 10000,
        positions: [],
        crossAccountValue: 10000,
      }),
    });

    // 前两档解出的 liq 落不回本档区间（50632.91 ∉ [0,10000)、50943.88 ∉ [10000,50000)），
    // 自洽的是第三档：60000 − (10000 − 1425) / 0.95 = 50973.68…
    // ⚠️ 退化单档（40x）会给出 50632.91——差 341，正是「tier 没通电」的可见症状。
    expect(estimate.liquidationPrice?.toFixed(2)).toBe("50973.68");

    // 判别力哨兵：同参数换成「meta 未带分档」的退化单档市场，答案必须不同（否则上面那条恒绿）。
    const degraded = MarginService.estimateForOrder({
      market: new PerpMarket({
        coin: "BTC",
        assetIndex: market.assetIndex,
        szDecimals: market.szDecimals,
        maxLeverage: market.maxLeverage,
        onlyIsolated: false,
        isDelisted: false,
      }),
      side: "long",
      size: 1,
      price: 60000,
      markPrice: 60000,
      midPrice: 60000,
      book: deepBook,
      leverage: 40,
      marginMode: "cross",
      account: new AccountSummary({
        address: "0x0000000000000000000000000000000000000001",
        accountValue: 10000,
        totalMarginUsed: 0,
        withdrawable: 10000,
        positions: [],
        crossAccountValue: 10000,
      }),
    });
    expect(degraded.liquidationPrice?.toFixed(2)).toBe("50632.91");
  });

  it("官方现场对拍：testnet BTC 0.9 张市价多，官方印 57,885", async () => {
    // 2026-08-17 与 app.hyperliquid-testnet.xyz 同瞬取数（isolated 17x / 无持仓 / maxSlippage 8%）：
    //   mid 63,326.5 · markPx 63,327 · 卖档真实快照（总深度 0.12347 < 0.9 ⇒ 盘口吃穿）
    //   ⇒ walk 兜底到滑点保护价：clearingPx = fmt(63,326.5 × 1.08) = 68,392（SIGLA-97）
    //   totalNtlPos = 68,392 × 0.9 = 61,552.8 落第三档 ⇒ av 地板 = /10 而非 /17（SIGLA-98）
    // 官方页面读数：Liquidation Price = 57,885。
    // 🔴 这条同时压住两票——耦合项：只接 tier 不接 clearingPx 会给 58,225，只接 clearingPx 更偏。
    const markets = (await repo().getPerpDexMultiverse()).markets;
    const market = markets.find((m) => m.coin === "BTC");
    if (market === undefined) throw new Error("BTC market missing");

    const asks = [
      { px: "63327.0", sz: "0.00285" },
      { px: "63328.0", sz: "0.00016" },
      { px: "63335.0", sz: "0.00017" },
      { px: "63338.0", sz: "0.00158" },
      { px: "63343.0", sz: "0.00069" },
      { px: "63354.0", sz: "0.00052" },
      { px: "63364.0", sz: "0.00035" },
      { px: "63375.0", sz: "0.00017" },
      { px: "63378.0", sz: "0.00189" },
      { px: "63399.0", sz: "0.00297" },
    ];

    const estimate = MarginService.estimateForOrder({
      market,
      side: "long",
      size: 0.9,
      price: 63326.5,
      markPrice: 63327,
      midPrice: 63326.5,
      book: { bids: [], asks },
      leverage: 17,
      marginMode: "isolated",
    });
    expect(estimate.liquidationPrice?.toFixed(0)).toBe("57885");
  });
});
