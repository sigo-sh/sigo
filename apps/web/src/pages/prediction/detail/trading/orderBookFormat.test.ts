import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_NUMBER_FORMAT, numberFormatConfig } from "@sigla/shared-kernel";

import {
  bookPriceDecimals,
  depthBarWidth,
  formatBookPriceCents,
  formatShares,
  formatTotalUsd,
} from "./orderBookFormat";

const bn = (v: string) => new BigNumber(v);

describe("盘口价格精度 —— 从 tick 派生，不写死", () => {
  it("tick 0.001 → 1 位小数（58.3¢，分得出墙在 58.1 还是 58.9）", () => {
    expect(formatBookPriceCents(bn("0.583"), bn("0.001"))).toBe("58.3¢");
  });

  it("tick 0.0025 → 2 位小数（实测存在的 tick，@sigla/widgets 的 10^-priceDecimals 模型表达不了它）", () => {
    expect(formatBookPriceCents(bn("0.5825"), bn("0.0025"))).toBe("58.25¢");
  });

  it("tick 0.01 → 整数分", () => {
    expect(formatBookPriceCents(bn("0.58"), bn("0.01"))).toBe("58¢");
  });

  it("tick 缺省 → 照价自身精度显示，**绝不回退硬编码 tick**", () => {
    expect(bookPriceDecimals(null)).toBeNull();
    expect(formatBookPriceCents(bn("0.583"), null)).toBe("58.3¢");
    expect(formatBookPriceCents(bn("0.58"), null)).toBe("58¢");
  });

  it("脏 tick（0 / 负 / NaN）当缺省处理，不炸也不假装有精度", () => {
    expect(bookPriceDecimals(bn("0"))).toBeNull();
    expect(bookPriceDecimals(bn("-0.01"))).toBeNull();
    expect(bookPriceDecimals(new BigNumber(NaN))).toBeNull();
  });
});

describe("盘口数字格式化", () => {
  it("SHARES / TOTAL 带千分位（照官方实测那三档的数字）", () => {
    expect(formatShares(bn("19453.04"))).toBe("19,453.04");
    expect(formatTotalUsd(bn("29877.61"))).toBe("$29,877.61");
    expect(formatTotalUsd(bn("2832207.25"))).toBe("$2,832,207.25");
  });
});

describe("深度条宽度 = 2% 底宽 + 占比×98%", () => {
  it("占比 0（极小的档）仍有 2% 底宽 —— 看得见", () => {
    expect(depthBarWidth(bn("0"))).toBe("2.00%");
  });

  it("占比 1（该侧全量）→ 满宽", () => {
    expect(depthBarWidth(bn("1"))).toBe("100.00%");
  });

  it("占比 0.5 → 51%", () => {
    expect(depthBarWidth(bn("0.5"))).toBe("51.00%");
  });
});

describe("数字格式偏好（SIGLA-1279）：档位价展示跟 withThousands", () => {
  afterEach(() => numberFormatConfig.set(DEFAULT_NUMBER_FORMAT));

  it("`1.234,56` 档：小数点换逗号，千分位数量级也跟着分组", () => {
    numberFormatConfig.set("1.234,56");
    expect(formatBookPriceCents(bn("0.583"), bn("0.001"))).toBe("58,3¢");
    expect(formatShares(bn("19453.04"))).toBe("19.453,04");
    expect(formatTotalUsd(bn("2832207.25"))).toBe("$2.832.207,25");
  });
});
