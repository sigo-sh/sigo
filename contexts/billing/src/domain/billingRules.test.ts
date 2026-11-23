import { describe, expect, it } from "vitest";

import { accessUntil, cryptoExpectedAmount, prorateCryptoUpgrade } from "./billingRules";

describe("accessUntil：付费订阅的访问截止 = 当期末 + 档位宽限天数", () => {
  it("宽限 7 天把截止推后整 7 个 UTC 日", () => {
    expect(accessUntil("2026-11-30T12:00:00.000Z", 7)).toBe("2026-12-07T12:00:00.000Z");
  });

  it("无宽限（加密预付 / free）截止即当期末", () => {
    expect(accessUntil("2026-11-30T12:00:00.000Z", 0)).toBe("2026-11-30T12:00:00.000Z");
  });
});

describe("cryptoExpectedAmount：加密订单应付额 = 标价本身（按付款人匹配，无尾数）", () => {
  it("返回规范化的标价十进制串", () => {
    expect(cryptoExpectedAmount("29")).toBe("29");
    expect(cryptoExpectedAmount("29.990")).toBe("29.99");
    expect(cryptoExpectedAmount("0.000001")).toBe("0.000001");
  });

  it("标价非法、非正或超过 6 位小数（HL usdSend 会截断）都直接拒绝", () => {
    expect(() => cryptoExpectedAmount("abc")).toThrow(RangeError);
    expect(() => cryptoExpectedAmount("0")).toThrow(RangeError);
    expect(() => cryptoExpectedAmount("-1")).toThrow(RangeError);
    expect(() => cryptoExpectedAmount("29.0000001")).toThrow(RangeError);
  });
});

describe("prorateCryptoUpgrade：加密预付期内升级，剩余价值按新档日价折成天数，向下取整", () => {
  it("剩 20 天 × 旧日价 1 = 20 的价值，在日价 3 的新档上折成 6 天（6.67 向下取整）", () => {
    expect(prorateCryptoUpgrade(20, "1", "3")).toEqual({ creditAmount: "20", convertedDays: 6 });
  });

  it("日价带小数时价值仍精确（BigNumber），不受浮点误差影响", () => {
    // 0.1 × 3 = 0.3，再除以 0.1 恰好 3 天；浮点会算成 2.9999… 而少给一天。
    expect(prorateCryptoUpgrade(3, "0.1", "0.1")).toEqual({
      creditAmount: "0.3",
      convertedDays: 3,
    });
  });

  it("剩 0 天折 0；新档日价非正、天数非整数直接拒绝", () => {
    expect(prorateCryptoUpgrade(0, "1", "3")).toEqual({ creditAmount: "0", convertedDays: 0 });
    expect(() => prorateCryptoUpgrade(5, "1", "0")).toThrow(RangeError);
    expect(() => prorateCryptoUpgrade(1.5, "1", "3")).toThrow(RangeError);
    expect(() => prorateCryptoUpgrade(-1, "1", "3")).toThrow(RangeError);
  });
});
