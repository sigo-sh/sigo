import { describe, expect, it } from "vitest";

import type { AccountAbstractionMode, AccountType } from "./accountAbstraction";
import {
  AccountTypeSwitchRejectedError,
  accountTypeSwitchRequirements,
  classifyAccountTypeSwitchReject,
} from "./accountTypeSwitch";

describe("accountTypeSwitchRequirements — FINDINGS 阻断矩阵", () => {
  it.each<[AccountAbstractionMode, AccountType, ReadonlyArray<string>]>([
    ["unifiedAccount", "portfolioMargin", ["flatAccount", "noLending"]],
    ["unifiedAccount", "manual", ["flatAccount"]],
    ["disabled", "portfolioMargin", ["flatAccount", "noLending"]],
    ["disabled", "unified", []],
    // PM 起点闲置余额自动生息，不算 Earn 供给
    ["portfolioMargin", "unified", ["flatAccount"]],
    ["portfolioMargin", "manual", ["flatAccount"]],
    // legacy 起点未实测，按最严格口径
    ["default", "unified", ["flatAccount"]],
    ["dexAbstraction", "portfolioMargin", ["flatAccount", "noLending"]],
  ])("%s → %s 需满足 %j", (from, to, expected) => {
    expect(accountTypeSwitchRequirements(from, to)).toEqual(expected);
  });

  it.each<[AccountAbstractionMode, AccountType]>([
    ["unifiedAccount", "unified"],
    ["default", "manual"],
  ])("目标即当前类型（%s → %s）：no-op 无条件", (from, to) => {
    expect(accountTypeSwitchRequirements(from, to)).toEqual([]);
  });
});

describe("classifyAccountTypeSwitchReject — HL 拒单原文（FINDINGS「拒单原文」）", () => {
  it.each([
    [
      "Cannot disable unified account with open positions, open orders, or active TWAP orders",
      "accountTypeSwitchBlocked",
    ],
    [
      "Cannot modify portfolio margin with open positions, open orders, active TWAP orders, borrows, or assets supplied to earn",
      "accountTypeSwitchBlocked",
    ],
    [
      "Portfolio margin requires account value of $10000 or total volume of $5000000.",
      "portfolioMarginIneligible",
    ],
  ] as const)("%s → %s", (message, kind) => {
    expect(classifyAccountTypeSwitchReject(message)).toBe(kind);
  });

  it("SDK 包装前缀不影响匹配", () => {
    expect(
      classifyAccountTypeSwitchReject(
        "Cannot process API request: Cannot disable unified account with open positions, open orders, or active TWAP orders",
      ),
    ).toBe("accountTypeSwitchBlocked");
  });

  it("无关错误 → undefined（交给通用写错误处理）", () => {
    expect(classifyAccountTypeSwitchReject("User rejected the request.")).toBeUndefined();
  });

  it("结构化错误携带分类，message 不再是 HL 原文", () => {
    const error = new AccountTypeSwitchRejectedError("portfolioMarginIneligible", {
      cause: new Error("Portfolio margin requires account value of $10000"),
    });
    expect(error.kind).toBe("portfolioMarginIneligible");
    expect(error.message).not.toContain("$10000");
  });
});
