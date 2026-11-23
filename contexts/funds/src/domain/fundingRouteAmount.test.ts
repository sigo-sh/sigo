import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { CctpFundingRoute, LegacyFundingRoute } from "./FundingRoute";
import {
  fundingAmountForPercent,
  minimumDepositForRoute,
  minimumWithdrawForRoute,
  netDepositForRoute,
  netWithdrawForRoute,
} from "./fundingRouteAmount";

describe("funding route amount policy", () => {
  // 快捷比例 chip（25% / 50% / Max）的填入值：容量方向恒向下，不足一个协议单位的尾数截掉。
  it("百分比金额按资产协议精度向下量化，Max 原样保留容量", () => {
    const decimals = 6;
    expect(fundingAmountForPercent(decimals, "38.8", 25).toFixed()).toBe("9.7");
    expect(fundingAmountForPercent(decimals, "42.129999", 50).toFixed()).toBe("21.064999");
    expect(fundingAmountForPercent(decimals, "42.129999", 100).toFixed()).toBe("42.129999");
    expect(fundingAmountForPercent(decimals, new BigNumber(0), 50).toFixed()).toBe("0");
    // 不足一个最小单位的比例落回 0，不出科学计数法、不为负。
    expect(fundingAmountForPercent(decimals, "0.000001", 25).toFixed()).toBe("0");
    expect(fundingAmountForPercent(decimals, "-1", 50).toFixed()).toBe("0");
  });

  it("CCTP minimum/net 与同一动态 fee 绑定，全程 BigNumber", () => {
    const route = {
      id: "cctp",
      balance: { decimals: 6 },
      withdraw: { feeSource: { decimals: 6 } },
    } as CctpFundingRoute;
    expect(minimumDepositForRoute(route, "0.2").toFixed()).toBe("0.4");
    expect(minimumWithdrawForRoute(route, "0.2").toFixed()).toBe("0.4");
    expect(netDepositForRoute(route, "10", "0.2").toFixed()).toBe("9.8");
    expect(netWithdrawForRoute(route, "10", "0.2").toFixed()).toBe("9.8");
  });

  it("legacy 使用自己的 5 USDC minimum、deposit 零费与 withdraw3 1 USDC 费", () => {
    const route = {
      id: "legacy-bridge",
      deposit: { minimumUsdc: "5" },
      withdraw: { feeUsdc: "1" },
    } as LegacyFundingRoute;
    expect(minimumDepositForRoute(route, null).toFixed()).toBe("5");
    expect(minimumWithdrawForRoute(route, null).toFixed()).toBe("2");
    expect(netDepositForRoute(route, new BigNumber("10"), null).toFixed()).toBe("10");
    expect(netWithdrawForRoute(route, "10", null).toFixed()).toBe("9");
  });
});
