import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  assessVaultCreationFunding,
  VAULT_CREATION_FEE_USDC,
  VAULT_CREATION_MINIMUM_DEPOSIT_USDC,
  VAULT_LEADER_MINIMUM_SHARE_PERCENT,
} from "./vaultCreationFunding";

describe("assessVaultCreationFunding", () => {
  it("使用 HL 官方最低入金与 creation fee 计算最低所需余额", () => {
    expect(VAULT_CREATION_MINIMUM_DEPOSIT_USDC.toFixed()).toBe("100");
    expect(VAULT_CREATION_FEE_USDC.toFixed()).toBe("10000");
    expect(VAULT_LEADER_MINIMUM_SHARE_PERCENT.toFixed()).toBe("5");

    const assessment = assessVaultCreationFunding({
      initialDeposit: "100",
      availableBalanceUsdc: new BigNumber("10100"),
    });

    expect(assessment.issue).toBeNull();
    expect(assessment.requiredBalanceUsdc?.toFixed()).toBe("10100");
  });

  it("拒绝低于 100 USDC 的初始入金", () => {
    const assessment = assessVaultCreationFunding({
      initialDeposit: "99.99",
      availableBalanceUsdc: new BigNumber("20000"),
    });

    expect(assessment.issue).toBe("belowMinimumDeposit");
  });

  it("余额不足以覆盖实际入金加 fee 时返回所需余额", () => {
    const assessment = assessVaultCreationFunding({
      initialDeposit: "100.01",
      availableBalanceUsdc: new BigNumber("10100"),
    });

    expect(assessment.issue).toBe("insufficientBalance");
    expect(assessment.requiredBalanceUsdc?.toFixed()).toBe("10100.01");
  });

  it("余额低于最低入金加 fee 的 10,100 USDC 门槛时阻止提交", () => {
    const assessment = assessVaultCreationFunding({
      initialDeposit: "100",
      availableBalanceUsdc: new BigNumber("10099.999999"),
    });

    expect(assessment.issue).toBe("insufficientBalance");
    expect(assessment.requiredBalanceUsdc?.toFixed()).toBe("10100");
  });

  it.each(["", "abc", "1.2.3", "NaN"])("拒绝无效输入 %s", (initialDeposit) => {
    const assessment = assessVaultCreationFunding({
      initialDeposit,
      availableBalanceUsdc: new BigNumber("20000"),
    });

    expect(assessment.issue).toBe(initialDeposit === "" ? "required" : "invalidAmount");
    expect(assessment.requiredBalanceUsdc).toBeNull();
  });

  it.each(["1e3", " 100 ", "-100", "+100", "1,000", "100.123"])(
    "拒绝非规范十进制串/超 2 位小数 %s（所见须等于所签，ADR-0134）",
    (initialDeposit) => {
      const assessment = assessVaultCreationFunding({
        initialDeposit,
        availableBalanceUsdc: new BigNumber("20000"),
      });

      expect(assessment.issue).toBe("invalidAmount");
      expect(assessment.requiredBalanceUsdc).toBeNull();
    },
  );

  it.each(["100", "100.12"])("接受规范十进制串、至多 2 位小数 %s", (initialDeposit) => {
    const assessment = assessVaultCreationFunding({
      initialDeposit,
      availableBalanceUsdc: new BigNumber("20000"),
    });

    expect(assessment.issue).toBeNull();
  });

  it("余额尚不可用时阻止提交", () => {
    const assessment = assessVaultCreationFunding({
      initialDeposit: "100",
      availableBalanceUsdc: null,
    });

    expect(assessment.issue).toBe("balanceUnavailable");
    expect(assessment.requiredBalanceUsdc?.toFixed()).toBe("10100");
  });
});
