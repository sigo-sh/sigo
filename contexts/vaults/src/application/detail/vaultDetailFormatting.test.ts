import { describe, expect, it } from "vitest";

import { formatVaultIntegerUsd, formatVaultPastMonthReturn } from "./vaultDetailFormatting";

describe("Vault 详情头卡格式", () => {
  it("TVL整数美元保留千分位，不切K/M；四舍五入后零不带负号", () => {
    expect(formatVaultIntegerUsd("116470923.4")).toBe("$116,470,923");
    expect(formatVaultIntegerUsd("10000.5")).toBe("$10,001");
    expect(formatVaultIntegerUsd("-0.1")).toBe("$0");
  });
  it("APR输入已是百分数，整数显示不再乘100，BN处理正负小数", () => {
    expect(formatVaultPastMonthReturn("2.71")).toBe("3%");
    expect(formatVaultPastMonthReturn("-2.71")).toBe("-3%");
    expect(formatVaultPastMonthReturn("0")).toBe("0%");
  });
});
