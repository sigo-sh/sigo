import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  accountTypeFromAbstraction,
  isPerpsSpotTransferVisible,
  isTransferToPerpsCtaVisible,
  isUnifiedBalanceMode,
  userAbstractionTargetFor,
  type AccountAbstractionMode,
} from "./accountAbstraction";

describe("Account abstraction", () => {
  it.each([
    ["unifiedAccount", "unified"],
    ["portfolioMargin", "portfolioMargin"],
    ["disabled", "manual"],
    ["default", "manual"],
    ["dexAbstraction", "manual"],
  ] as const)("把 HL 读态 %s 映射为产品类型 %s", (mode, expected) => {
    expect(accountTypeFromAbstraction(mode)).toBe(expected);
  });

  it.each([
    ["unified", "unifiedAccount"],
    ["portfolioMargin", "portfolioMargin"],
    ["manual", "disabled"],
  ] as const)("把产品类型 %s 映射为 user-signed 目标 %s", (type, expected) => {
    expect(userAbstractionTargetFor(type)).toBe(expected);
  });

  it.each([
    ["unifiedAccount", true],
    ["portfolioMargin", true],
    ["disabled", false],
    ["default", false],
    ["dexAbstraction", false],
  ] as ReadonlyArray<readonly [AccountAbstractionMode, boolean]>)(
    "%s 的统一余额判据为 %s",
    (mode, expected) => {
      expect(isUnifiedBalanceMode(mode)).toBe(expected);
    },
  );
});

describe("isPerpsSpotTransferVisible", () => {
  const address = "0x0000000000000000000000000000000000000001" as Address;

  it.each(["disabled", "default", "dexAbstraction"] as const)("Manual（%s）显示", (mode) => {
    expect(isPerpsSpotTransferVisible(address, mode)).toBe(true);
  });

  it.each(["unifiedAccount", "portfolioMargin"] as const)("%s 隐藏", (mode) => {
    expect(isPerpsSpotTransferVisible(address, mode)).toBe(false);
  });

  it("已连接、模式未读到时隐藏；未连接时显示（同 HL，点击走登录门）", () => {
    expect(isPerpsSpotTransferVisible(address, undefined)).toBe(false);
    expect(isPerpsSpotTransferVisible(undefined, undefined)).toBe(true);
  });
});

describe("isTransferToPerpsCtaVisible（SIGLA-1282）", () => {
  it.each(["disabled", "default", "dexAbstraction"] as const)(
    "Manual（%s）且 accountValue 为 0：显示",
    (mode) => {
      expect(isTransferToPerpsCtaVisible(mode, true)).toBe(true);
    },
  );

  it.each(["disabled", "default", "dexAbstraction"] as const)(
    "Manual（%s）但 accountValue 非 0：不显示",
    (mode) => {
      expect(isTransferToPerpsCtaVisible(mode, false)).toBe(false);
    },
  );

  it.each(["unifiedAccount", "portfolioMargin"] as const)(
    "%s 即便 accountValue 为 0 也不显示（无划转语义）",
    (mode) => {
      expect(isTransferToPerpsCtaVisible(mode, true)).toBe(false);
    },
  );

  it("accountMode 未读到时不显示，避免首帧闪烁", () => {
    expect(isTransferToPerpsCtaVisible(undefined, true)).toBe(false);
  });
});
