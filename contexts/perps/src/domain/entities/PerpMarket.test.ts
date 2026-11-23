import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  MIN_NOTIONAL_USDC,
  perpBaseSymbol,
  perpHeaderName,
  PerpMarket,
  type PerpMarketFields,
} from "./PerpMarket";

function makeMarket(overrides: Partial<PerpMarketFields> = {}): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
    ...overrides,
  });
}

describe("perpHeaderName — metadata 未就绪时的第一帧", () => {
  it("主 DEX 保持既有 USDC，HIP-3 未知抵押币只显示 base", () => {
    expect(perpHeaderName("ETH", undefined)).toBe("ETH-USDC");
    expect(perpHeaderName("xyz:TSLA", undefined)).toBe("TSLA");
    expect(perpHeaderName("ez:ETH", "EZSUSD")).toBe("ETH-EZSUSD");
  });
});

describe("PerpMarket — 构造 & 字段", () => {
  it("字段 1:1 映射", () => {
    const m = makeMarket({ coin: "BTC", szDecimals: 5, maxLeverage: 40 });
    expect(m.coin).toBe("BTC");
    expect(m.szDecimals).toBe(5);
    expect(m.maxLeverage).toBe(40);
  });

  it("displayName 返回 {COIN}-USDC", () => {
    expect(makeMarket({ coin: "ETH" }).displayName).toBe("ETH-USDC");
    expect(makeMarket({ coin: "kPEPE" }).displayName).toBe("kPEPE-USDC");
    expect(makeMarket({ coin: "0G" }).displayName).toBe("0G-USDC");
  });

  it.each([
    ["ETH", null, "ETH"],
    ["BTC", null, "BTC"],
    ["ez:ETH", "ez", "ETH"],
    ["xyz:TSLA", "xyz", "TSLA"],
    ["yex:US3M", "yex", "US3M"],
    ["builder:asset:series", "builder", "asset:series"],
    ["", null, ""],
  ] as const)("baseSymbol 展示 %s → %s，协议身份不变", (coin, perpDex, expected) => {
    const market = makeMarket({ coin, perpDex });
    expect(market.baseSymbol).toBe(expected);
    expect(perpBaseSymbol(coin)).toBe(expected);
    expect(market.coin).toBe(coin);
    expect(market.chaseKey).toBe(coin);
    expect(market.displayName).toBe(`${coin}-USDC`);
  });

  it.each([
    ["ETH", null, "ETH"],
    ["xyz:TSLA", "xyz", "TSLA (xyz)"],
    ["yex:US3M", "yex", "US3M (yex)"],
  ] as const)("filterLabel（SIGLA-1289，对齐官方）：%s → %s", (coin, perpDex, expected) => {
    expect(makeMarket({ coin, perpDex }).filterLabel).toBe(expected);
  });

  it("isMainDex 以规范化后的 perpDex 发布主 DEX 归属", () => {
    expect(makeMarket().isMainDex).toBe(true);
    expect(makeMarket({ perpDex: null }).isMainDex).toBe(true);
    expect(makeMarket({ coin: "xyz:TEST", perpDex: "xyz" }).isMainDex).toBe(false);
  });

  it("头部名使用所属 DEX 的真实抵押币，协议名与其它展示名不变", () => {
    const main = makeMarket();
    const xyz = makeMarket({ coin: "xyz:TSLA", perpDex: "xyz" });
    const ez = makeMarket({ coin: "ez:ETH", perpDex: "ez" });
    expect(main.headerName(undefined)).toBe("ETH-USDC");
    expect(main.headerName("USDH")).toBe("ETH-USDC");
    expect(xyz.headerName("USDC")).toBe("TSLA-USDC");
    expect(ez.headerName("EZSUSD")).toBe("ETH-EZSUSD");
    expect(ez.headerName(undefined)).toBe("ETH");
    expect(ez.headerName("")).toBe("ETH");
    expect(xyz.coin).toBe("xyz:TSLA");
    expect(xyz.displayName).toBe("xyz:TSLA-USDC");
  });

  it("isTradable：主 DEX 下架市场不可交易，正常市场可交易（HL delisting 后不再接受任何新订单）", () => {
    expect(makeMarket({ coin: "MATIC", isDelisted: true }).isTradable).toBe(false);
    expect(makeMarket({ coin: "ETH", isDelisted: false }).isTradable).toBe(true);
  });

  it("priceMaxDecimals = max(0, 6 - szDecimals)", () => {
    expect(makeMarket({ szDecimals: 0 }).priceMaxDecimals).toBe(6);
    expect(makeMarket({ szDecimals: 4 }).priceMaxDecimals).toBe(2);
    expect(makeMarket({ szDecimals: 5 }).priceMaxDecimals).toBe(1);
    // 防御性边界：szDecimals 不应 >6 但若发生，max(0, ...) clamp
    expect(makeMarket({ szDecimals: 10 }).priceMaxDecimals).toBe(0);
  });
});

describe("PerpMarket — formatPrice / formatSize 委托语义", () => {
  it("BTC szDecimals=5 formatPrice", () => {
    const btc = makeMarket({ coin: "BTC", szDecimals: 5 });
    expect(btc.formatPrice("74064.55")).toBe("74064");
    expect(btc.formatPrice("74064")).toBe("74064");
    expect(btc.formatPrice("9999.9")).toBe("9999.9");
  });

  it("ETH szDecimals=4 formatPrice", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });
    expect(eth.formatPrice("2311.123")).toBe("2311.1");
  });

  it("formatSize 按 szDecimals 截断", () => {
    const btc = makeMarket({ coin: "BTC", szDecimals: 5 });
    expect(btc.formatSize("1.234567")).toBe("1.23456");
    expect(btc.formatSize("0.00001")).toBe("0.00001");
  });

  it("safeBN 守卫：空串 / NaN 字符串 / null 等价 0（formatSize 0 抛错）", () => {
    const btc = makeMarket({ coin: "BTC", szDecimals: 5 });
    // formatPrice("") → safeBN("") = 0 → integer → "0"
    expect(btc.formatPrice("")).toBe("0");
    expect(btc.formatPrice("abc")).toBe("0");
    // formatSize("") → 0 → SDK 行为：抛 RangeError
    expect(() => btc.formatSize("")).toThrow(RangeError);
  });

  it("接受 BigNumber 实例输入", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });
    expect(eth.formatPrice(new BigNumber("2311.123"))).toBe("2311.1");
  });

  it("roundSizeToLot 截断到 lot 并返回 BigNumber（不抛错）", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });
    expect(eth.roundSizeToLot("0.0302").toFixed()).toBe("0.0302");
    expect(eth.roundSizeToLot("1.234567").toFixed()).toBe("1.2345");
  });

  it("roundSizeToLot sub-lot 正数 floor 到 0（formatSize 此处会抛，故展示/守卫走本方法）", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });
    // 0.0302 × 0.1% = 0.0000302 → 截断到 4dp = 0；正数 sub-lot 不能进 formatSize（抛 RangeError）
    const subLot = new BigNumber("0.0000302");
    expect(eth.roundSizeToLot(subLot).isZero()).toBe(true);
    expect(eth.roundSizeToLot(subLot).toFixed()).toBe("0");
    expect(() => eth.formatSize(subLot)).toThrow(RangeError);
    // 空串 / NaN 等价 0，亦不抛
    expect(eth.roundSizeToLot("").toFixed()).toBe("0");
  });

  it("formatSizeForDisplay 补齐 szDecimals，且 sub-lot → 补零后的 0 不抛错", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });
    const btc = makeMarket({ coin: "BTC", szDecimals: 5 });
    expect(eth.formatSizeForDisplay("0.1")).toBe("0.1000");
    expect(btc.formatSizeForDisplay("0.1")).toBe("0.10000");
    expect(eth.formatSizeForDisplay("1.234567")).toBe("1.2345");
    expect(eth.formatSizeForDisplay("0.0000302")).toBe("0.0000");
    expect(() => eth.formatSize("0.0000302")).toThrow(RangeError); // 提交守卫仍在
    expect(eth.formatSize("0.1")).toBe("0.1"); // 提交语义不补零
  });

  it("formatApproxSize 四舍五入（与 formatSizeForDisplay 的截断分工），NaN 不外溢", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });
    const hype = makeMarket({ coin: "HYPE", szDecimals: 2 });
    // SIGLA-141 实测：100 HYPE / 30m ⇒ 100 ÷ 61 = 1.6393，官方印 ~1.64 而非截断的 1.63。
    expect(hype.formatApproxSize("1.639344")).toBe("1.64");
    expect(hype.formatSizeForDisplay("1.639344")).toBe("1.63");
    expect(eth.formatApproxSize("0.0181818")).toBe("0.0182");
    // 千分位与 NaN 守卫与展示口径一致。
    expect(eth.formatApproxSize("12345.6")).toBe("12,345.6000");
    expect(eth.formatApproxSize("abc")).toBe("0.0000");
  });

  it("formatSizeForInput 对齐 lot 但不补零，且 dust 截断为 0 不抛错", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });
    expect(eth.formatSizeForInput("0.1")).toBe("0.1");
    expect(eth.formatSizeForInput("1.234567")).toBe("1.2345");
    expect(eth.formatSizeForInput("0.0000302")).toBe("0");
  });
});

describe("PerpMarket — 参考价缺失时以值自身定量级（SIGLA-1228）", () => {
  const avax = makeMarket({ coin: "AVAX", szDecimals: 2 });

  it.each([undefined, null, "", "abc", "0"])("referencePrice=%j 不补成 maxDp 位尾零", (ref) => {
    expect(avax.formatOfficialPriceForDisplay("10.065", ref)).toBe("10.065");
    expect(avax.formatOfficialPriceFormattedForDisplay("10.538", ref)).toBe("10.538");
    expect(avax.createOfficialPriceFormatterForDisplay(ref)("10.065")).toBe("10.065");
  });

  it("参考价到达后同量级结果不变", () => {
    expect(avax.formatOfficialPriceForDisplay("10.065", "10.07")).toBe("10.065");
    expect(avax.createOfficialPriceFormatterForDisplay("10.07")("10.065")).toBe("10.065");
  });
});

describe("PerpMarket — formatPriceFormatted / formatSizeFormatted（带千分位）", () => {
  it("镜像权威值按 market 精度 ROUND_HALF_UP，且保留尾零与千分位", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });

    expect(eth.formatOfficialPriceForDisplay("1904.96", "1904.7")).toBe("1905.0");
    expect(eth.formatOfficialPriceFormattedForDisplay("1904.96", "1904.7")).toBe("1,905.0");
    expect(eth.formatOfficialPriceFormattedForDisplay("1868.7789075489", "1904.7")).toBe("1,868.8");
    expect(eth.formatOfficialPriceFormattedForDisplay("1885.0", "1904.7")).toBe("1,885.0");
  });

  it("展示价按当前中间价确定的 market 精度补齐尾零", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });

    expect(eth.formatPriceForDisplay("1902", "1904.7")).toBe("1902.0");
    expect(eth.formatPriceForDisplay("1901.04", "1904.7")).toBe("1901.0");
    expect(eth.formatPriceFormattedForDisplay("1902", "1904.7")).toBe("1,902.0");
  });

  it("价格差走不抛错的展示路径：sub-tick 步长照常定点，不像 formatPrice 那样 RangeError", () => {
    const btc = makeMarket({ coin: "BTC", szDecimals: 5, maxLeverage: 40 });

    // BTC 展示精度 = min(6−5, 5 sig figs) → 90000 量级下 0 位。
    expect(btc.formatPriceDeltaFormattedForDisplay("1000", "90000")).toBe("1,000");
    // sub-tick 步长（90000.1→90000.2 铺 3 档）：formatPrice 会抛，展示路径必须给出可读值，
    // 且不能把非零步长印成 0——参考价那一档是 0 位小数时退到该市场的小数位上限。
    expect(() => btc.formatPriceFormatted("0.05")).toThrow(RangeError);
    expect(btc.formatPriceDeltaFormattedForDisplay("0.05", "90000")).toBe("0.1");
    // 参考价缺失 → 直接就是小数位上限（1 位）。
    expect(btc.formatPriceDeltaFormattedForDisplay("0.05", null)).toBe("0.1");
    // 真正的零仍然印 0，不做任何退档。
    expect(btc.formatPriceDeltaFormattedForDisplay("0", "90000")).toBe("0");
  });

  it("绑定 formatter 后同一 market 共用参考价精度，且不同量级不做 coin 特判", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });
    const sol = makeMarket({ coin: "SOL", szDecimals: 2 });
    const btc = makeMarket({ coin: "BTC", szDecimals: 5 });

    expect(eth.createOfficialPriceFormatterForDisplay("1904.7")("2000")).toBe("2,000.0");
    expect(sol.createOfficialPriceFormatterForDisplay("76.713")("76.69")).toBe("76.690");
    expect(btc.createOfficialPriceFormatterForDisplay("64260")("64260")).toBe("64,260");
  });

  it("中间价缺失时回退到该市场价格小数位上限", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });

    expect(eth.formatPriceForDisplay("1902", undefined)).toBe("1902.00");
    expect(eth.formatPriceForDisplay("1902", null)).toBe("1902.00");
  });

  it("提交价格格式化不补尾零", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });

    expect(eth.formatPrice("1902")).toBe("1902");
    expect(eth.formatPriceFormatted("1902")).toBe("1,902");
  });

  it("整数 / 含小数 / 边界场景（值需先过 HL 规则）", () => {
    const btc = makeMarket({ coin: "BTC", szDecimals: 5 });
    // 整数永远合法，6+ 位也加千分位
    expect(btc.formatPriceFormatted("60000")).toBe("60,000");
    expect(btc.formatPriceFormatted("123456789")).toBe("123,456,789");
    // 5 sig figs + 1 dp（BTC priceMaxDecimals=1）
    expect(btc.formatPriceFormatted("9999.9")).toBe("9,999.9");
    // 千位内整数不加分隔
    expect(btc.formatPriceFormatted("999")).toBe("999");
    // safeBN：空串 / NaN 等价 0
    expect(btc.formatPriceFormatted("0")).toBe("0");
    expect(btc.formatPriceFormatted("")).toBe("0");
  });

  it("ETH (szDecimals=4) 带 2dp 小数千分位", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });
    expect(eth.formatPriceFormatted("1234.56")).toBe("1,234.5"); // formatPrice 截 5 sig figs
    expect(eth.formatPriceFormatted("12.34")).toBe("12.34");
  });

  it("formatSizeFormatted 同样加千分位", () => {
    const meme = makeMarket({ coin: "kPEPE", szDecimals: 0 });
    expect(meme.formatSizeFormatted("1234567")).toBe("1,234,567");
  });

  it("formatSizeFormatted 展示路径不抛错：sub-lot dust → '0'（不像 formatSize 崩页）", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });
    // 正常值与 formatSize 一致（仍加千分位）
    expect(eth.formatSizeFormatted("1234.5678")).toBe("1,234.5678");
    // dust 截断到 0：展示补齐精度且不抛错（formatSize 此处会抛）
    expect(() => eth.formatSizeFormatted("0.0000302")).not.toThrow();
    expect(eth.formatSizeFormatted("0.0000302")).toBe("0.0000");
    expect(() => eth.formatSize("0.0000302")).toThrow(RangeError);
  });
});

describe("PerpMarket — formatOrderBookQuoteValue", () => {
  it("formatOrderBookQuoteValue 按 whole-USDC half-up 舍入并加千分位", () => {
    const m = makeMarket();

    expect(m.formatOrderBookQuoteValue("116.96")).toBe("117");
    expect(m.formatOrderBookQuoteValue("419.52")).toBe("420");
    expect(m.formatOrderBookQuoteValue("2225.75")).toBe("2,226");
    expect(m.formatOrderBookQuoteValue("0.49")).toBe("0");
    expect(m.formatOrderBookQuoteValue("0.50")).toBe("1");
    expect(m.formatOrderBookQuoteValue("-0.49")).toBe("0");
  });
});

describe("PerpMarket — 所选杠杆的有限最大仓位名义额", () => {
  const tieredMarket = makeMarket({
    marginTiers: [
      { lowerBound: new BigNumber(0), maxLeverage: 25 },
      { lowerBound: new BigNumber(20_000), maxLeverage: 10 },
      { lowerBound: new BigNumber(50_000), maxLeverage: 5 },
      { lowerBound: new BigNumber(200_000), maxLeverage: 3 },
    ],
  });

  it("返回仍允许所选杠杆的最后一档之后的 lowerBound", () => {
    expect(tieredMarket.maxPositionNotionalAtLeverage(10)?.toFixed()).toBe("50000");
    expect(tieredMarket.maxPositionNotionalAtLeverage(15)?.toFixed()).toBe("20000");
    expect(tieredMarket.maxPositionNotionalAtLeverage(20)?.toFixed()).toBe("20000");
    expect(tieredMarket.maxPositionNotionalAtLeverage(25)?.toFixed()).toBe("20000");
  });

  it("跨档边界时切换到对应的有限上界", () => {
    expect(tieredMarket.maxPositionNotionalAtLeverage(11)?.toFixed()).toBe("20000");
    expect(tieredMarket.maxPositionNotionalAtLeverage(10)?.toFixed()).toBe("50000");
    expect(tieredMarket.maxPositionNotionalAtLeverage(6)?.toFixed()).toBe("50000");
    expect(tieredMarket.maxPositionNotionalAtLeverage(5)?.toFixed()).toBe("200000");
  });

  it("所选杠杆落在无上界档或市场只有单档时返回 null", () => {
    expect(tieredMarket.maxPositionNotionalAtLeverage(3)).toBeNull();
    expect(tieredMarket.maxPositionNotionalAtLeverage(1)).toBeNull();
    expect(makeMarket().maxPositionNotionalAtLeverage(10)).toBeNull();
  });
});

// ADR-0134 三门方向锁：同一批半位样本喂两个门——镜像权威值恒 HALF_UP、协议量化按 side
// 取 floor / ceil。样本挑在「小数位上限」与「5 sig figs」两条规则各自的进位边界上，
// 且含 halfUp ≠ ceil 的行，任一门的方向被改回默认值都会红。
const PRICE_DIRECTION_SAMPLES = [
  // ETH szDecimals=4 → 小数位上限 2，进位发生在小数位那一档
  { coin: "ETH", szDecimals: 4, input: "12.345", floor: "12.34", halfUp: "12.35", ceil: "12.35" },
  { coin: "ETH", szDecimals: 4, input: "12.341", floor: "12.34", halfUp: "12.34", ceil: "12.35" },
  // BTC szDecimals=5 → 小数位上限 1，5 sig figs 先收紧，半位进位跨到整数
  {
    coin: "BTC",
    szDecimals: 5,
    input: "74064.55",
    floor: "74064",
    halfUp: "74065",
    ceil: "74065",
  },
  // 官方 testnet bundle z3 按原值量级取 1dp，进位后仍保留该小数位。
  {
    coin: "BTC",
    szDecimals: 5,
    input: "9999.95",
    floor: "9999.9",
    halfUp: "10000.0",
    ceil: "10000",
  },
  {
    coin: "BTC",
    szDecimals: 5,
    input: "9999.94",
    floor: "9999.9",
    halfUp: "9999.9",
    ceil: "10000",
  },
] as const;

describe("PerpMarket — price 三门方向（ADR-0134）", () => {
  // SIGLA-1160：官方 testnet bundle config-B9nbF9py.js 的 z3 固定原值量级小数位、单次舍入。
  it.each([
    { coin: "BTC", szDecimals: 5, input: "163304.8", expected: "163,305" },
    { coin: "BTC", szDecimals: 5, input: "162849.3", expected: "162,849" },
    { coin: "BTC", szDecimals: 5, input: "160476.2", expected: "160,476" },
    { coin: "BTC", szDecimals: 5, input: "120345.5", expected: "120,346" },
    { coin: "AVAX", szDecimals: 2, input: "10.1434737", expected: "10.143" },
    { coin: "AVAX", szDecimals: 2, input: "10.1614737", expected: "10.161" },
    { coin: "ETH", szDecimals: 4, input: "2455.7627058824", expected: "2,455.8" },
    { coin: "ETH", szDecimals: 4, input: "1904.96", expected: "1,905.0" },
  ])(
    "两壳 footer / 确认页展示 $coin $input → $expected",
    ({ coin, szDecimals, input, expected }) => {
      const market = makeMarket({ coin, szDecimals });
      // web footer 绑定自身参考价；web 确认页、mobile footer / ConfirmSheet 直接格式化。
      expect(market.formatOfficialPriceFormattedForDisplay(input, input)).toBe(expected);
      expect(market.formatOfficialPriceFormatted(input)).toBe(expected);
      expect(market.createOfficialPriceFormatterForDisplay(input)(input)).toBe(expected);
    },
  );

  it("镜像门保留 safeBN 保护和过小价异常", () => {
    const eth = makeMarket();
    expect(eth.formatOfficialPrice("")).toBe("0.00");
    expect(eth.formatOfficialPrice("abc")).toBe("0.00");
    expect(eth.formatOfficialPrice("Infinity")).toBe("Infinity");
    expect(() => eth.formatOfficialPrice("0.0001")).toThrow(RangeError);
  });

  it.each(PRICE_DIRECTION_SAMPLES)(
    "镜像权威值门恒 ROUND_HALF_UP：$coin $input → $halfUp",
    ({ coin, szDecimals, input, halfUp }) => {
      expect(makeMarket({ coin, szDecimals }).formatOfficialPrice(input)).toBe(halfUp);
    },
  );

  it.each(PRICE_DIRECTION_SAMPLES)(
    "协议量化门 buy → floor：$coin $input → $floor",
    ({ coin, szDecimals, input, floor }) => {
      expect(makeMarket({ coin, szDecimals }).roundToValidTick(input, "buy")).toBe(floor);
    },
  );

  it.each(PRICE_DIRECTION_SAMPLES)(
    "协议量化门 sell → ceil：$coin $input → $ceil",
    ({ coin, szDecimals, input, ceil }) => {
      expect(makeMarket({ coin, szDecimals }).roundToValidTick(input, "sell")).toBe(ceil);
    },
  );

  it("镜像门四种形态同向：裸值 / 千分位 / 补尾零 / formatter 工厂", () => {
    const eth = makeMarket({ coin: "ETH", szDecimals: 4 });

    expect(eth.formatOfficialPrice("1234.56")).toBe("1234.6");
    expect(eth.formatOfficialPriceFormatted("1234.56")).toBe("1,234.6");
    expect(eth.formatOfficialPriceForDisplay("1234.56", "1234.5")).toBe("1234.6");
    expect(eth.formatOfficialPriceFormattedForDisplay("1234.56", "1234.5")).toBe("1,234.6");
    expect(eth.createOfficialPriceFormatterForDisplay("1234.5")("1234.56")).toBe("1,234.6");
  });
});

describe("PerpMarket — toWirePrice 断言门（ADR-0134 决策 3）", () => {
  const btc = makeMarket({ coin: "BTC", szDecimals: 5 });

  it("合法 tick 原样序列化（不带指数、不补尾零）", () => {
    expect(btc.toWirePrice("9999.9")).toBe("9999.9");
    expect(btc.toWirePrice("74064")).toBe("74064");
    expect(btc.toWirePrice(new BigNumber("9999.90"))).toBe("9999.9");
  });

  it("非法价抛错而非静默规整——上游漏规整必须在开发期炸出来", () => {
    expect(() => btc.toWirePrice("74064.55")).toThrow(RangeError); // 超小数位上限
    expect(() => btc.toWirePrice("74064.5")).toThrow(RangeError); // 超 5 sig figs
    expect(() => btc.toWirePrice("0")).toThrow(RangeError); // 协议不收 0 价
    expect(() => btc.toWirePrice("-1")).toThrow(RangeError);
    expect(() => btc.toWirePrice("abc")).toThrow(RangeError);
  });
});

describe("PerpMarket — 校验器", () => {
  it("isValidPriceTick", () => {
    const btc = makeMarket({ coin: "BTC", szDecimals: 5 });
    expect(btc.isValidPriceTick("74064")).toBe(true); // 整数
    expect(btc.isValidPriceTick("74064.5")).toBe(false); // 6 sig figs
    expect(btc.isValidPriceTick("9999.9")).toBe(true); // 5 sig figs / 1 dp
    expect(btc.isValidPriceTick("9999.95")).toBe(false); // 6 sig figs
  });

  it("roundToValidTick buy = floor / sell = ceil", () => {
    const btc = makeMarket({ coin: "BTC", szDecimals: 5 });
    expect(btc.roundToValidTick("74064.55", "buy")).toBe("74064");
    expect(btc.roundToValidTick("74064.55", "sell")).toBe("74065");
    // 整数 round 后保持不变
    expect(btc.roundToValidTick("74064", "buy")).toBe("74064");
    expect(btc.roundToValidTick("74064", "sell")).toBe("74064");
  });

  it("isValidSizeLot", () => {
    const btc = makeMarket({ coin: "BTC", szDecimals: 5 });
    expect(btc.isValidSizeLot("0.00001")).toBe(true);
    expect(btc.isValidSizeLot("0.000001")).toBe(false);
    const kpepe = makeMarket({ coin: "kPEPE", szDecimals: 0 });
    expect(kpepe.isValidSizeLot("1")).toBe(true);
    expect(kpepe.isValidSizeLot("1.5")).toBe(false);
  });

  it(`isAboveMinNotional ≥ $${MIN_NOTIONAL_USDC} 边界`, () => {
    const m = makeMarket();
    expect(m.isAboveMinNotional("100", "0.099")).toBe(false); // $9.9
    expect(m.isAboveMinNotional("100", "0.1")).toBe(true); // $10.0
    expect(m.isAboveMinNotional("100", "0.101")).toBe(true); // $10.1
    // 负值 / 0 守卫
    expect(m.isAboveMinNotional("0", "100")).toBe(false);
    expect(m.isAboveMinNotional("100", "0")).toBe(false);
    expect(m.isAboveMinNotional("-100", "0.5")).toBe(false);
  });
});
