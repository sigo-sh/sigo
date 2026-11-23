import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { AccountSummary } from "../../domain/entities/AccountSummary";
import { PerpMarket } from "../../domain/entities/PerpMarket";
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

const ADDR = "0x1111111111111111111111111111111111111111" as unknown as Address;

function aaveMarket(): PerpMarket {
  return new PerpMarket({
    coin: "AAVE",
    assetIndex: 0,
    szDecimals: 2,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: false,
  });
}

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

describe("SIGLA-13 — Cross 预估强平价", () => {
  it("分离账户：扣除已有 cross 维持保证金", () => {
    // AAVE-USDC / 10x / size=10 / mark=95.91；账户 equity 555.61，Cross 净值 545.02，已有 cross mm=28.49。
    // 求解器口径：liveAccountValue = cross account_value − 已有 cross mm（净仓 mm 由求解器自己减）。
    const account = new AccountSummary({
      address: ADDR,
      accountValue: "555.61",
      totalMarginUsed: "0",
      withdrawable: "555.61",
      positions: [],
      spotUsdcTotal: "551.45",
      totalUnrealizedPnl: "4.16",
      crossAccountValue: "545.02",
      maintenanceMarginUsed: "28.49",
    });
    const input = {
      market: aaveMarket(),
      size: "10",
      price: "95.91",
      book: bookAt("95.91"),
      leverage: 10,
      marginMode: "cross" as const,
      accountMode: "default" as const,
      account,
    };

    const longEstimate = MarginService.estimateForOrder({ ...input, side: "long" });
    const shortEstimate = MarginService.estimateForOrder({ ...input, side: "short" });

    // liveAccountValue = Cross 净值 545.02 − 已有 cross mm 28.49（本 coin 无持仓 ⇒ 不加回）
    expect(longEstimate.liveAccountValue.toFixed()).toBe("516.53");
    expect(longEstimate.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("46.59");
    expect(shortEstimate.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("140.54");
  });

  it("unified 账户：Cross 抵押只取 spot USDC，不重复加 perp Cross accountValue", () => {
    // Chrome 实测回归：unified 账户 930.05 USDC 全在 spot，空仓时 Cross accountValue=0。
    // 若只用 Cross 摘要，AAVE 10 张会被当成零抵押，强平价错误地贴近现价。
    const account = new AccountSummary({
      address: ADDR,
      accountValue: "0",
      totalMarginUsed: "0",
      withdrawable: "0",
      positions: [],
      spotUsdcTotal: "930.05",
      totalUnrealizedPnl: "0",
      crossAccountValue: "25",
      maintenanceMarginUsed: "0",
    });
    const est = MarginService.estimateForOrder({
      market: aaveMarket(),
      side: "long",
      size: "10",
      price: "94.25",
      book: bookAt("94.25"),
      leverage: 10,
      marginMode: "cross",
      accountMode: "unifiedAccount",
      account,
    });

    expect(est.liveAccountValue.toFixed()).toBe("930.05");
    expect(est.liquidationPrice?.decimalPlaces(3).toFixed()).toBe("1.311");
  });

  it("官方 testnet 回归：AAVE Value 2000 / Limit 90 的 Long 强平价为 47.502", () => {
    const account = new AccountSummary({
      address: ADDR,
      accountValue: "1.407166",
      totalMarginUsed: "0.9423",
      withdrawable: "0",
      positions: [],
      spotUsdcTotal: "997.464477",
      totalUnrealizedPnl: "3.354",
      crossAccountValue: "1.407166",
      maintenanceMarginUsed: "0.37692",
    });
    const estimate = MarginService.estimateForOrder({
      market: aaveMarket(),
      side: "long",
      size: "22.22",
      price: "90",
      book: bookAt("90"),
      leverage: 10,
      marginMode: "cross",
      accountMode: "unifiedAccount",
      account,
    });

    expect(estimate.liveAccountValue.toFixed()).toBe("997.087557");
    expect(estimate.liquidationPrice?.toFixed(3)).toBe("47.502");
  });

  it("订单面板按 HL 最近值舍入展示做空预估强平价", () => {
    const market = ethMarket();
    const account = new AccountSummary({
      address: ADDR,
      accountValue: "0",
      totalMarginUsed: "0",
      withdrawable: "0",
      positions: [],
      spotUsdcTotal: "930.053112",
      totalUnrealizedPnl: "0",
      crossAccountValue: "0",
      maintenanceMarginUsed: "0",
    });
    const estimate = MarginService.estimateForOrder({
      market,
      side: "short",
      size: "0.1",
      price: "1860.1",
      book: bookAt("1860.1"),
      leverage: 20,
      marginMode: "cross",
      accountMode: "unifiedAccount",
      account,
    });

    expect(estimate.liquidationPrice?.toFixed()).toBe("10941.79521568627450980392");
    expect(market.formatOfficialPriceFormatted(estimate.liquidationPrice ?? 0)).toBe("10,942");
  });
});
