import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { safeBN, safeBNNullable } from "./Money";

describe("safeBN 三守卫", () => {
  it("NaN 守卫：非法字符串 → 0（不是 NaN）", () => {
    expect(safeBN("abc").toString()).toBe("0");
    expect(safeBN("abc").isNaN()).toBe(false);
  });

  it("空串 / null / undefined 守卫 → 0", () => {
    expect(safeBN("").toString()).toBe("0");
    expect(safeBN(null).toString()).toBe("0");
    expect(safeBN(undefined).toString()).toBe("0");
  });

  it("合法数值原样（string / number / BigNumber）", () => {
    expect(safeBN("123.45").toString()).toBe("123.45");
    expect(safeBN(0.1).toString()).toBe("0.1");
    expect(safeBN(new BigNumber("9.9")).toString()).toBe("9.9");
  });

  it("NaN BigNumber 入参 → 0", () => {
    expect(safeBN(new BigNumber("xyz")).toString()).toBe("0");
  });

  it("0 原样（不被守卫误吞）", () => {
    expect(safeBN(0).toString()).toBe("0");
    expect(safeBN("0").toString()).toBe("0");
  });
});

describe("safeBNNullable 缺省即 null", () => {
  it("NaN / 空串 / null / undefined → null（区分缺省与 0）", () => {
    expect(safeBNNullable("abc")).toBeNull();
    expect(safeBNNullable("")).toBeNull();
    expect(safeBNNullable(null)).toBeNull();
    expect(safeBNNullable(undefined)).toBeNull();
    expect(safeBNNullable(new BigNumber("xyz"))).toBeNull();
  });

  it("合法数值原样（含 0，不被守卫误吞成 null）", () => {
    expect(safeBNNullable("123.45")?.toString()).toBe("123.45");
    expect(safeBNNullable(0)?.toString()).toBe("0");
    expect(safeBNNullable("0")?.toString()).toBe("0");
    expect(safeBNNullable(new BigNumber("9.9"))?.toString()).toBe("9.9");
  });
});
