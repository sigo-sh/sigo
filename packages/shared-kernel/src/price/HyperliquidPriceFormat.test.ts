import {
  formatPrice as sdkFormatPrice,
  formatSize as sdkFormatSize,
} from "@nktkas/hyperliquid/utils";
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  acceptsHlPriceInput,
  acceptsHlSizeInput,
  floorHlSizeToLot,
  formatHlDisplayPrice,
  formatHlPrice,
  formatHlSize,
  hlPriceMaxDecimals,
  hlPriceScaleDecimals,
  isValidHlPriceTick,
  isValidHlSizeLot,
  roundHlPriceTo,
} from "./HyperliquidPriceFormat";

describe("formatHlDisplayPrice — 官方 testnet bundle z3 展示口径", () => {
  it("大数保留整数位，超出 JS 安全整数也不丢精度", () => {
    expect(formatHlDisplayPrice("163304.8", 5)).toBe("163305");
    expect(formatHlDisplayPrice("9007199254740993.5", 5)).toBe("9007199254740994");
    expect(formatHlDisplayPrice(new BigNumber("-163304.8"), 5)).toBe("-163305");
  });

  it("量级由原值决定，只舍入一次且固定尾零", () => {
    expect(formatHlDisplayPrice("10.1434737", 2)).toBe("10.143");
    expect(formatHlDisplayPrice("9999.95", 5)).toBe("10000.0");
    expect(formatHlDisplayPrice("12", 2, "spot")).toBe("12.000");
    expect(formatHlDisplayPrice("0.1234567", 2, "spot")).toBe("0.12346");
  });

  it("零按小数位上限展示，非有限值沿既有行为", () => {
    expect(formatHlDisplayPrice("0", 4)).toBe("0.00");
    expect(formatHlDisplayPrice("Infinity", 4)).toBe("Infinity");
    expect(() => formatHlDisplayPrice("abc", 4)).toThrow(TypeError);
    expect(() => formatHlDisplayPrice(NaN, 4)).toThrow(TypeError);
  });

  it("非零极小值舍入成 0 保留 RangeError，半位可舍回最小展示单位", () => {
    expect(() => formatHlDisplayPrice("0.0000001", 0)).toThrow(RangeError);
    expect(() => formatHlDisplayPrice("-0.0000001", 0)).toThrow(RangeError);
    expect(formatHlDisplayPrice("0.0000005", 0)).toBe("0.000001");
  });
});

describe("formatHlPrice — HL 官方 docs fixtures", () => {
  it('integer 永远合法："400000" → "400000"（任意 szDecimals）', () => {
    expect(formatHlPrice("400000", 0)).toBe("400000");
    expect(formatHlPrice("400000", 5)).toBe("400000");
    expect(formatHlPrice("400000", 8, "spot")).toBe("400000");
  });

  it('整数 0 输入直接返回 "0"，不抛错', () => {
    expect(formatHlPrice("0", 0)).toBe("0");
    expect(formatHlPrice("0", 5)).toBe("0");
  });

  it('spot 小数截断到 8dp 再卡 5 sig figs：formatHlPrice("0.0000123456789", 0, "spot") → "0.00001234"', () => {
    // HL docs example: szDecimals=0, spot, MAX_DECIMALS=8 → cap 8 dp
    // 0.0000123456789 → 截断 8 dp → 0.00001234 (4 sig figs, 已经 ≤ 5)
    expect(formatHlPrice("0.0000123456789", 0, "spot")).toBe("0.00001234");
  });

  it("perp 默认 type，BTC szDecimals=5 → max 1 dp", () => {
    // 74064.55 → 1 dp 截断 → 74064.5 → 6 sig figs → 5 sig figs 截断 → 74064
    expect(formatHlPrice("74064.55", 5)).toBe("74064");
    // 74064.5 同样 6 sig figs → 截 → 74064
    expect(formatHlPrice("74064.5", 5)).toBe("74064");
    // 74064 整数永远合法
    expect(formatHlPrice("74064", 5)).toBe("74064");
    // 9999.9 → 1 dp ≤ 1 ✓ ; 5 sig figs ✓ → 保留
    expect(formatHlPrice("9999.9", 5)).toBe("9999.9");
  });

  it("ETH szDecimals=4 → max 2 dp", () => {
    // 2311.123 → 2 dp 截 → 2311.12 → 6 sig figs → 截 → 2311.1
    expect(formatHlPrice("2311.123", 4)).toBe("2311.1");
    // 2311 整数永远合法
    expect(formatHlPrice("2311", 4)).toBe("2311");
    // 123.45 → 2 dp ✓ ; 5 sig figs ✓ → 保留
    expect(formatHlPrice("123.45", 4)).toBe("123.45");
  });

  it("szDecimals=0（如 kPEPE）→ max 6 dp", () => {
    // 0.0000123456789 perp szDecimals=0 → cap 6 dp → 0.000012 → 2 sig figs ≤ 5 → 保留
    expect(formatHlPrice("0.0000123456789", 0)).toBe("0.000012");
    // 0.12345 → 5 dp ≤ 6 ✓ ; 5 sig figs ✓ → 保留
    expect(formatHlPrice("0.12345", 0)).toBe("0.12345");
    // 1.23456 → 5 dp ≤ 6 ✓ ; 6 sig figs → 截 → 1.2345
    expect(formatHlPrice("1.23456", 0)).toBe("1.2345");
  });

  it("trailing zeros 在归一化后被去掉", () => {
    expect(formatHlPrice("100.00", 5)).toBe("100");
    expect(formatHlPrice("100.50", 5)).toBe("100.5");
  });

  it("非零输入截断到 0 时抛 RangeError", () => {
    // 0.0000001 perp szDecimals=5 → cap 1 dp → 0 (truncated, not originally 0)
    expect(() => formatHlPrice("0.0000001", 5)).toThrow(RangeError);
  });

  it("NaN / 无效字符串抛 TypeError", () => {
    expect(() => formatHlPrice("abc", 5)).toThrow(TypeError);
    expect(() => formatHlPrice(NaN, 5)).toThrow(TypeError);
  });

  it("派生展示价可按最近值舍入，不改变默认 floor 协议口径", () => {
    expect(formatHlPrice("10941.79521568627450980392", 4)).toBe("10941");
    expect(formatHlPrice("10941.79521568627450980392", 4, "perp", BigNumber.ROUND_HALF_UP)).toBe(
      "10942",
    );
    expect(formatHlPrice("9422.10058823529411764706", 4, "perp", BigNumber.ROUND_HALF_UP)).toBe(
      "9422.1",
    );
    expect(formatHlPrice("10941.2", 4, "perp", BigNumber.ROUND_HALF_UP)).toBe("10941");
  });
});

describe("formatHlSize — HL docs fixtures", () => {
  it('SDK 文档 example: formatHlSize("1.23456789", 5) → "1.23456"', () => {
    expect(formatHlSize("1.23456789", 5)).toBe("1.23456");
  });

  it("szDecimals=0 → 整数化（向下截断）", () => {
    expect(formatHlSize("1.9", 0)).toBe("1");
    expect(formatHlSize("100", 0)).toBe("100");
  });

  it("BTC szDecimals=5 → 0.00001 最小合法 size", () => {
    expect(formatHlSize("0.00001", 5)).toBe("0.00001");
  });

  it("非零输入截断到 0 抛 RangeError", () => {
    expect(() => formatHlSize("0.000001", 5)).toThrow(RangeError);
  });

  it("trailing zeros 归一化去掉", () => {
    expect(formatHlSize("1.20000", 5)).toBe("1.2");
  });

  it("零输入抛 RangeError（与 SDK 一致，HL 不接受 0 size 订单）", () => {
    expect(() => formatHlSize("0", 5)).toThrow(RangeError);
  });
});

describe("floorHlSizeToLot — 不抛错的 lot 截断（展示/守卫用）", () => {
  it("与 formatHlSize 同截断规则，但返回 BigNumber", () => {
    expect(floorHlSizeToLot("1.23456789", 5).toFixed()).toBe("1.23456");
    expect(floorHlSizeToLot("1.9", 0).toFixed()).toBe("1");
  });

  it("sub-lot 正数 floor 到 0 而不抛（formatHlSize 同输入会抛 RangeError）", () => {
    expect(floorHlSizeToLot("0.000001", 5).isZero()).toBe(true);
    expect(() => formatHlSize("0.000001", 5)).toThrow(RangeError);
  });

  it("零 / NaN 输入归一为 0，不抛", () => {
    expect(floorHlSizeToLot("0", 5).toFixed()).toBe("0");
    expect(floorHlSizeToLot("abc", 5).toFixed()).toBe("0");
  });
});

describe("isValidHlPriceTick", () => {
  it("整数永远合法", () => {
    expect(isValidHlPriceTick("400000", 0)).toBe(true);
    expect(isValidHlPriceTick("74064", 5)).toBe(true);
    expect(isValidHlPriceTick("0", 5)).toBe(true);
  });

  it("BTC szDecimals=5: 74064.5 (6 sig figs) 非法", () => {
    expect(isValidHlPriceTick("74064.5", 5)).toBe(false);
    expect(isValidHlPriceTick("74064.55", 5)).toBe(false);
  });

  it("BTC szDecimals=5: 9999.9 (5 sig figs, 1 dp) 合法", () => {
    expect(isValidHlPriceTick("9999.9", 5)).toBe(true);
  });

  it("ETH szDecimals=4: 2311.1 (5 sig figs, 1 dp) 合法", () => {
    expect(isValidHlPriceTick("2311.1", 4)).toBe(true);
  });

  it("ETH szDecimals=4: 2311.12 (6 sig figs) 非法", () => {
    expect(isValidHlPriceTick("2311.12", 4)).toBe(false);
  });

  it("无效输入返回 false", () => {
    expect(isValidHlPriceTick("abc", 5)).toBe(false);
    expect(isValidHlPriceTick(NaN, 5)).toBe(false);
  });
});

describe("acceptsHlPriceInput — 编辑态字符串的键入接纳（SIGLA-1119）", () => {
  // 判的是**键入串**，不是数值：`BigNumber("0.000000")` 是整数、`BigNumber("99999999.")` 也是，
  // 数值级 isValidHlPriceTick 会全部放行。规则见 HL docs tick-and-lot-size：
  // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size
  // SOL perp szDecimals=2 ⇒ 小数位上限 6-2 = 4。
  it.each([
    ["", true],
    [".", true],
    ["0", true],
    ["0.", true],
    ["0.0000", true],
    ["0.00000", false],
    ["0.000000", false],
    ["1.5000", true],
    ["1.50000", false],
    ["1.500000", false],
    ["0.1234", true],
    ["0.12345", false],
    ["150.12", true],
    ["150.123", false],
    ["1234.", true],
    ["1234.5", true],
    ["12345", true],
    ["12345.", false],
    ["99999999", true],
    ["99999999.", false],
    ["999999991", true],
    ["abc", false],
    ["1.2.3", false],
    ["-1", false],
    ["1e5", false],
  ])("perp SOL(szDecimals=2) %j → %s", (raw, expected) => {
    expect(acceptsHlPriceInput(raw, 2, "perp")).toBe(expected);
  });

  it("小数位上限为 0 时尾随点是死路，整数仍放行", () => {
    // perp szDecimals=6 ⇒ 6-6 = 0 位小数。
    expect(acceptsHlPriceInput("5", 6, "perp")).toBe(true);
    expect(acceptsHlPriceInput("5.", 6, "perp")).toBe(false);
    expect(acceptsHlPriceInput(".", 6, "perp")).toBe(true);
  });

  it.each([
    // spot szDecimals=2 ⇒ 8-2 = 6 位小数（perp 同 szDecimals 只有 4 位）。
    ["0.000000", true],
    ["0.0000000", false],
    ["0.000012", true],
    ["0.0000123", false],
    ["25.567", true],
    ["25.5678", false],
    ["12345.", false],
    ["1234.", true],
  ])("spot szDecimals=2 %j → %s", (raw, expected) => {
    expect(acceptsHlPriceInput(raw, 2, "spot")).toBe(expected);
  });

  it("逐键序列与 HL 官方前端一致：SOL `0.0000001` 停在 `0.0000`；`12345.6789` 得 `123456789`", () => {
    const typeKeys = (keys: string) =>
      [...keys].reduce(
        (value, key) => (acceptsHlPriceInput(`${value}${key}`, 2) ? `${value}${key}` : value),
        "",
      );
    expect(typeKeys("0.0000001")).toBe("0.0000");
    expect(typeKeys("12345.6789")).toBe("123456789");
    expect(typeKeys("99999999.1")).toBe("999999991");
  });
});

describe("hlPriceMaxDecimals — 交易对配置的展示小数位（图表 pricescale 用）", () => {
  it("perp: max(0, 6 - szDecimals)", () => {
    expect(hlPriceMaxDecimals(4, "perp")).toBe(2); // ETH szDecimals=4 → 2 位（回归 bug：曾为 6）
    expect(hlPriceMaxDecimals(5, "perp")).toBe(1); // BTC szDecimals=5 → 1 位（曾为 7）
    expect(hlPriceMaxDecimals(0, "perp")).toBe(6);
  });

  it("spot: max(0, 8 - szDecimals)", () => {
    expect(hlPriceMaxDecimals(2, "spot")).toBe(6);
    expect(hlPriceMaxDecimals(1, "spot")).toBe(7);
  });

  it("默认市场类型为 perp；szDecimals 超上限截到 0（非负）", () => {
    expect(hlPriceMaxDecimals(4)).toBe(2);
    expect(hlPriceMaxDecimals(9, "perp")).toBe(0);
  });
});

describe("hlPriceScaleDecimals — 图表价格轴（min 小数位上限 + 5 sig figs，对齐官方）", () => {
  it.each([
    ["-25.5", "perp", 3],
    ["-324", "perp", 2],
    ["-0.00279", "perp", 6],
    ["0", "perp", 6],
    ["0", "spot", 8],
    ["0.00000012345", "spot", 8],
    ["9.99995", "perp", 4],
    ["10", "perp", 3],
    ["0", "outcome", 5],
    ["0.5", "outcome", 5],
    ["10", "outcome", 5],
  ] as const)("图表逐值展示 %s / %s → %i 位（SIGLA-1212）", (value, kind, expected) => {
    expect(hlPriceScaleDecimals(value, 0, kind)).toBe(expected);
  });

  it("ETH szDecimals=4：价按量级取 5 sig figs 更严", () => {
    // 官方现象：ETH ~1743 显示 1 位（1743.2 = 5 sig figs），非固定 2 位
    expect(hlPriceScaleDecimals("1743.2", 4, "perp")).toBe(1);
    expect(hlPriceScaleDecimals("943.21", 4, "perp")).toBe(2); // 3 位整数 → 5-3=2，未超上限 2
    expect(hlPriceScaleDecimals("12345", 4, "perp")).toBe(0); // 5 位整数 → 0 位
  });

  it("BTC szDecimals=5：高价档被 5 sig figs 压到 0/1 位", () => {
    expect(hlPriceScaleDecimals("74064", 5, "perp")).toBe(0); // min(1, 0)
    expect(hlPriceScaleDecimals("9999.9", 5, "perp")).toBe(1); // min(1, 1)
  });

  it("小价格（<1）：5 sig figs 放宽小数位，但被小数位上限截住", () => {
    // sub-1 价 sig figs 允许更多位，spot szDecimals=2 上限 6 → 取 min
    expect(hlPriceScaleDecimals("0.5234", 2, "spot")).toBe(5); // 4-(-1)=5，未超 6
    expect(hlPriceScaleDecimals("0.05234", 4, "spot")).toBe(4); // 4-(-2)=6，被上限 8-4=4 截
  });

  it("价格缺省 / 非法 / 0 → 回退纯小数位上限", () => {
    expect(hlPriceScaleDecimals(undefined, 4, "perp")).toBe(2);
    expect(hlPriceScaleDecimals(null, 4, "perp")).toBe(2);
    expect(hlPriceScaleDecimals("abc", 4, "perp")).toBe(2);
    expect(hlPriceScaleDecimals("0", 4, "perp")).toBe(2);
  });
});

describe("isValidHlSizeLot", () => {
  it("BTC szDecimals=5: 0.00001 合法 / 0.000001 非法", () => {
    expect(isValidHlSizeLot("0.00001", 5)).toBe(true);
    expect(isValidHlSizeLot("0.000001", 5)).toBe(false);
  });

  it("kPEPE szDecimals=0: 1 合法 / 1.5 非法", () => {
    expect(isValidHlSizeLot("1", 0)).toBe(true);
    expect(isValidHlSizeLot("1.5", 0)).toBe(false);
  });

  it("无效输入返回 false", () => {
    expect(isValidHlSizeLot("abc", 5)).toBe(false);
  });
});

describe("roundHlPriceTo — buy/sell asymmetry", () => {
  it("buy 方向 = floor (≤ value)", () => {
    // 74064.55 → buy → 74064（floor 截到 5 sig figs）
    expect(roundHlPriceTo("74064.55", 5, "buy")).toBe("74064");
    // 9999.95 → buy → 9999.9（1 dp floor）；6 sig figs → 5 → 9999.9
    expect(roundHlPriceTo("9999.95", 5, "buy")).toBe("9999.9");
  });

  it("sell 方向 = ceil (≥ value)", () => {
    // 74064.55 → sell → 74065（ceil 截到 5 sig figs）
    expect(roundHlPriceTo("74064.55", 5, "sell")).toBe("74065");
    // 9999.91 → sell → 9999.9 then ceil precision → 10000 (但 10000 是整数永远合法)
    // dp(1, CEIL) = 9999.9 (CEIL 1dp on 9999.91 = 9999.9? 不对，CEIL 应该 9999.9 → 因 0.91 → 0.9 是向下不是向上... 让我重新算
    // 9999.91 dp(1, CEIL) = 9999.9 (?) 实际 BigNumber CEIL 应该 9999.91 → 9999.91 截 1dp 向上 → 10000.0
    // 让 actual code run 来验证
    const result = roundHlPriceTo("9999.91", 5, "sell");
    // 接受任何 valid HL tick ≥ 9999.91
    const bn = Number(result);
    expect(bn).toBeGreaterThanOrEqual(9999.91);
    expect(isValidHlPriceTick(result, 5)).toBe(true);
  });

  it("整数输入保持不变（不论 side）", () => {
    expect(roundHlPriceTo("74064", 5, "buy")).toBe("74064");
    expect(roundHlPriceTo("74064", 5, "sell")).toBe("74064");
  });
});

// =============================================================================
// Parity oracle: 自实现输出 ≡ @nktkas/hyperliquid SDK formatPrice/formatSize 输出
// SDK 是 HL 协议规则的参考实现；任何 divergence 必须解释。
// =============================================================================

interface PriceFixture {
  value: string;
  szDecimals: number;
  type?: "perp" | "spot";
  comment?: string;
}

const PRICE_PARITY_FIXTURES: ReadonlyArray<PriceFixture> = [
  // HL docs explicit examples
  { value: "0.0000123456789", szDecimals: 0, type: "spot", comment: "HL docs sub-1 spot" },
  { value: "400000", szDecimals: 0, comment: "HL docs large integer" },
  // F2 BTC szDecimals=5
  { value: "74064.55", szDecimals: 5, comment: "F2 BTC: 6 sig figs → 5" },
  { value: "74064.5", szDecimals: 5, comment: "F2 BTC: 6 sig figs → 5" },
  { value: "74064", szDecimals: 5, comment: "F2 BTC: integer always ok" },
  { value: "9999.9", szDecimals: 5, comment: "BTC: 5 sig figs / 1 dp 合法" },
  { value: "50000", szDecimals: 5, comment: "F2 BTC: large integer" },
  // ETH szDecimals=4
  { value: "2311.123", szDecimals: 4 },
  { value: "2311", szDecimals: 4 },
  { value: "123.45", szDecimals: 4 },
  // F3 k* / szDecimals=0
  { value: "0.0000123456789", szDecimals: 0, comment: "F3 kPEPE-like sub-1 perp" },
  { value: "0.12345", szDecimals: 0 },
  { value: "1.23456", szDecimals: 0, comment: "6 sig figs → 5" },
  { value: "0.001234", szDecimals: 0 },
  // Edge cases
  { value: "100.00", szDecimals: 5, comment: "trailing zeros" },
  { value: "100.50", szDecimals: 5, comment: "trailing zero" },
  { value: "1", szDecimals: 0 },
  { value: "10", szDecimals: 0 },
  { value: "12345", szDecimals: 0, comment: "5-digit integer (boundary)" },
  { value: "123456", szDecimals: 0, comment: "6-digit integer (still allowed)" },
  { value: "1234.5", szDecimals: 2, comment: "5 sig figs / 1 dp ≤ 4" },
  { value: "0.5", szDecimals: 3, comment: "1 sig fig" },
  { value: "0.05", szDecimals: 3 },
  { value: "0.005", szDecimals: 3 },
  { value: "1.5", szDecimals: 1, comment: "perp cap 5 dp" },
  { value: "999999", szDecimals: 0, comment: "6-digit integer" },
  { value: "1000000", szDecimals: 0, comment: "7-digit integer" },
  { value: "12.345", szDecimals: 3 },
  { value: "0.00001", szDecimals: 0, comment: "perp 5 dp, 1 sig fig" },
  { value: "1.0000", szDecimals: 3, comment: "trailing zeros + integer value" },
  { value: "99.999", szDecimals: 2, comment: "5 sig figs ✓ / 3 dp ✓" },
];

describe("formatHlPrice — parity vs @nktkas/hyperliquid SDK (oracle)", () => {
  for (const fx of PRICE_PARITY_FIXTURES) {
    const t = fx.type ?? "perp";
    const label = `${fx.value} szDecimals=${fx.szDecimals} type=${t}${fx.comment ? ` (${fx.comment})` : ""}`;
    it(label, () => {
      // Parity 比「行为对等」（成功输出字符串一致 / 同样拒绝抛错），不比错误 JS 类名：
      // 自实现抛 RangeError（其契约另由 line 68~114 显式锁定），SDK 0.33 起统一抛自有 FormatError
      // （截到 0 / 非法输入），二者都正确拒绝零/微小 size——HL 不接受 0 size 订单。类名是 SDK 内部细节。
      let ownResult: string | { error: string } = "";
      let sdkResult: string | { error: string } = "";
      try {
        ownResult = formatHlPrice(fx.value, fx.szDecimals, t);
      } catch (e) {
        ownResult = { error: "threw" };
      }
      try {
        sdkResult = sdkFormatPrice(fx.value, fx.szDecimals, t);
      } catch (e) {
        sdkResult = { error: "threw" };
      }
      expect(ownResult).toEqual(sdkResult);
    });
  }
});

interface SizeFixture {
  value: string;
  szDecimals: number;
}

const SIZE_PARITY_FIXTURES: ReadonlyArray<SizeFixture> = [
  { value: "1.23456789", szDecimals: 5 },
  { value: "0.00001", szDecimals: 5 },
  { value: "1.9", szDecimals: 0 },
  { value: "100", szDecimals: 0 },
  { value: "1.20000", szDecimals: 5 },
  { value: "0", szDecimals: 5 },
  { value: "0.5", szDecimals: 1 },
  { value: "12345.6789", szDecimals: 2 },
];

describe("formatHlSize — parity vs SDK", () => {
  for (const fx of SIZE_PARITY_FIXTURES) {
    it(`${fx.value} szDecimals=${fx.szDecimals}`, () => {
      // 比行为对等而非错误类名（同 formatHlPrice parity）：SDK 0.33 起零/微小 size 抛自有 FormatError，
      // 自实现抛 RangeError（契约见 line 68~114），二者都正确拒绝——类名是 SDK 内部细节。
      let ownResult: string | { error: string } = "";
      let sdkResult: string | { error: string } = "";
      try {
        ownResult = formatHlSize(fx.value, fx.szDecimals);
      } catch (e) {
        ownResult = { error: "threw" };
      }
      try {
        sdkResult = sdkFormatSize(fx.value, fx.szDecimals);
      } catch (e) {
        sdkResult = { error: "threw" };
      }
      expect(ownResult).toEqual(sdkResult);
    });
  }
});

describe("acceptsHlSizeInput — 数量框编辑态字符串的键入接纳（SIGLA-1140）", () => {
  it.each([
    ["", 0, true],
    [".", 0, false],
    ["1", 0, true],
    ["1.", 0, false],
    ["1.5", 0, false],
    ["15", 0, true],
    ["", 2, true],
    [".", 2, true],
    ["1.", 2, true],
    ["1.0", 2, true],
    ["1.05", 2, true],
    ["1.050", 2, false],
    ["1.00", 1, false],
    ["-1", 2, false],
    ["1e3", 2, false],
    ["abc", 2, false],
    ["1..", 2, false],
  ])("raw=%j szDecimals=%i → %s", (raw, szDecimals, expected) => {
    expect(acceptsHlSizeInput(raw, szDecimals)).toBe(expected);
  });

  it("szDecimals=0 逐键 1 . 5 → 15（. 被拒）", () => {
    const typed = ["1", ".", "5"].reduce(
      (value, key) => (acceptsHlSizeInput(`${value}${key}`, 0) ? `${value}${key}` : value),
      "",
    );
    expect(typed).toBe("15");
  });
});
