import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  coreTokenSendLegsFor,
  coreTokenSendMaximum,
  createCoreTokenSendAsset,
  createCoreTokenSendPerpsAsset,
  normalizeCoreTokenSendAmount,
  validateCoreTokenSendAmount,
  type CoreTokenSendAsset,
} from "./CoreTokenSendAsset";

const PURR = createCoreTokenSendAsset({
  name: "PURR",
  tokenIndex: 1,
  tokenId: "0xc1fb593aeffbeb02f85e0308e9956a90",
  weiDecimals: 5,
  isHyperEvmNative: false,
}) as CoreTokenSendAsset;

describe("createCoreTokenSendAsset", () => {
  it("拼出 sendAsset 逐字 token 标识与派生 system address", () => {
    expect(PURR.hyperliquidToken).toBe("PURR:0xc1fb593aeffbeb02f85e0308e9956a90");
    expect(PURR.systemAddress).toBe("0x2000000000000000000000000000000000000001");
  });

  it("HYPE 用固定 system address 而不是派生值", () => {
    const hype = createCoreTokenSendAsset({
      name: "HYPE",
      tokenIndex: 1105,
      tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
      weiDecimals: 8,
      isHyperEvmNative: true,
    });
    expect(hype?.systemAddress).toBe("0x2222222222222222222222222222222222222222");
  });

  it("精度非法或标识缺失时不可用", () => {
    const base = { name: "X", tokenIndex: 3, tokenId: "0xabc", isHyperEvmNative: false };
    expect(createCoreTokenSendAsset({ ...base, weiDecimals: -1 })).toBeNull();
    expect(createCoreTokenSendAsset({ ...base, weiDecimals: 1.5 })).toBeNull();
    expect(createCoreTokenSendAsset({ ...base, weiDecimals: 2, tokenId: "" })).toBeNull();
    expect(createCoreTokenSendAsset({ ...base, weiDecimals: 2, name: "" })).toBeNull();
  });
});

describe("coreTokenSendMaximum", () => {
  it("等于 total − hold 并向下量化到 weiDecimals", () => {
    expect(coreTokenSendMaximum(PURR, "12.3456789", "2.1").toFixed()).toBe("10.24567");
  });

  it("hold 超过 total 时 clamp 为 0，不返回负数", () => {
    expect(coreTokenSendMaximum(PURR, "1", "3").toFixed()).toBe("0");
  });

  it("向下量化，绝不进位到超过真实可用额度", () => {
    expect(coreTokenSendMaximum(PURR, "0.999999", "0").toFixed()).toBe("0.99999");
  });
});

describe("validateCoreTokenSendAmount", () => {
  const max = new BigNumber("10.24567");

  it("空输入与非数不是同一档", () => {
    expect(validateCoreTokenSendAmount(PURR, "", max)).toBe("empty");
    expect(validateCoreTokenSendAmount(PURR, "abc", max)).toBe("nan");
  });

  it("零与负数是非正数", () => {
    expect(validateCoreTokenSendAmount(PURR, "0", max)).toBe("non-positive");
    expect(validateCoreTokenSendAmount(PURR, "-1", max)).toBe("non-positive");
  });

  it("超出可用额度被拦下，等于上限放行", () => {
    expect(validateCoreTokenSendAmount(PURR, "10.24568", max)).toBe("exceeds-balance");
    expect(validateCoreTokenSendAmount(PURR, "10.24567", max)).toBeNull();
  });
});

describe("normalizeCoreTokenSendAmount", () => {
  it("向下截断到 weiDecimals 且不留尾随零", () => {
    expect(normalizeCoreTokenSendAmount(PURR, "1.2000000", "10")).toBe("1.2");
    expect(normalizeCoreTokenSendAmount(PURR, "1.234567", "10")).toBe("1.23456");
  });

  it("非法金额抛错而不是静默送出错误 wire", () => {
    expect(() => normalizeCoreTokenSendAmount(PURR, "99", "10")).toThrow(RangeError);
  });
});

describe("createCoreTokenSendPerpsAsset", () => {
  const PERPS = createCoreTokenSendPerpsAsset();

  it("Perps 腿逐字：空串 dex + token USDC + 2 位精度", () => {
    expect(PERPS.dex).toBe("");
    expect(PERPS.hyperliquidToken).toBe("USDC");
    expect(PERPS.decimals).toBe(2);
  });

  it("没有对应的 HyperEVM system address——守卫据此拦下一切 system 地址", () => {
    expect(PERPS.systemAddress).toBeNull();
  });

  it("MAX 是 withdrawable 向下取 2 位", () => {
    expect(coreTokenSendMaximum(PERPS, "543.219", 0).toFixed()).toBe("543.21");
  });

  it("超过 2 位小数的金额向下量化后再上 wire", () => {
    expect(normalizeCoreTokenSendAmount(PERPS, "1.239", "543.21")).toBe("1.23");
  });
});

describe("coreTokenSendLegsFor", () => {
  it.each(["unifiedAccount", "portfolioMargin"] as const)(
    "统一余额口径（%s）只有单档，强制 Spot 腿",
    (mode) => {
      expect(coreTokenSendLegsFor(mode)).toEqual(["spot"]);
    },
  );

  it("分离账户暴露 Perps / Spot 双档", () => {
    expect(coreTokenSendLegsFor("default")).toEqual(["perps", "spot"]);
  });

  it("模式尚未读到时也只出单档，绝不先把 Perps 档亮出来", () => {
    expect(coreTokenSendLegsFor(undefined)).toEqual(["spot"]);
  });
});
