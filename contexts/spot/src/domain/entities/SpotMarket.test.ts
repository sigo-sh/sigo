import { describe, expect, it } from "vitest";

import { SpotMarket } from "./SpotMarket";

// HYPE-like spot：szDecimals=2 → priceMaxDecimals = MAX_SPOT_DECIMALS(8) - 2 = 6
const m = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1105,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: false,
});

describe("SpotMarket", () => {
  it("tokenIdx 是 base token 的 HL token index", () => {
    const m2 = new SpotMarket({
      name: "HYPE",
      tokenIdx: 1105,
      assetIndex: 1035,
      wsCoin: "@1035",
      szDecimals: 2,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
      isCanonical: false,
      isStrict: false,
    });
    expect(m2.tokenIdx).toBe(1105);
  });

  it("displayName = {NAME}/{QUOTE}（无显示名映射时即 L1 名）", () => {
    expect(m.displayName).toBe("HYPE/USDC");
  });

  it("displayName 走 base / quote 显示名，L1 名 name / quote 不变", () => {
    const usdt = new SpotMarket({
      ...m,
      name: "TZERO",
      baseDisplayName: "USDT",
      quote: "USDT0",
      quoteDisplayName: "USDT",
    });
    expect(usdt.displayName).toBe("USDT/USDT");
    expect(usdt.name).toBe("TZERO");
    expect(usdt.quote).toBe("USDT0");
  });

  it("tokenDisplayName：本 pair 的 base / quote L1 名映射成显示名，其余原样（spot fill feeToken 用）", () => {
    const pair = new SpotMarket({
      ...m,
      name: "ACDD",
      quote: "TZERO",
      quoteDisplayName: "USDT",
    });
    expect(pair.tokenDisplayName("TZERO")).toBe("USDT");
    expect(pair.tokenDisplayName("ACDD")).toBe("ACDD");
    expect(pair.tokenDisplayName("HYPE")).toBe("HYPE");
  });

  it("contractAddress = tokenId（非 canonical 币，如 HYPE，对齐官方 Contract 列）", () => {
    // 官方展示 tokenId（非 evmContract.address——后者对原生 HYPE 为零地址）
    expect(m.contractAddress).toBe("0x7317beb7cceed72ef0b346074cc8e7ab");
  });

  it("contractAddress = tokenId（canonical PURR 仍展示 Contract）", () => {
    const purr = new SpotMarket({
      name: "PURR",
      tokenIdx: 1,
      assetIndex: 0,
      wsCoin: "PURR/USDC",
      szDecimals: 0,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
      isCanonical: true,
      isStrict: false,
    });
    expect(purr.contractAddress).toBe("0xc4bf3f870c0e9465323c0b6ed28096c2");
  });

  it("contractAddress = null（settlement token USDC 不展示 Contract）", () => {
    const usdc = new SpotMarket({
      name: "USDC",
      tokenIdx: 0,
      assetIndex: 0,
      wsCoin: "@0",
      szDecimals: 8,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0xeb62eee3685fc4c43992febcd9e75443",
      isCanonical: true,
      isStrict: false,
    });
    expect(usdc.contractAddress).toBeNull();
  });

  it("formatPrice 用 spot 精度（8-szDecimals=6 位、5 sig figs）", () => {
    // 5 sig figs：12.345（5 位有效），6 位小数上限内 → 合法
    expect(m.formatPrice("12.345")).toBe("12.345");
  });

  it("展示价按当前价格量级补齐尾零，提交价格保持不补零", () => {
    const ethLike = new SpotMarket({
      name: "ETH",
      tokenIdx: 151,
      assetIndex: 1036,
      wsCoin: "@1036",
      szDecimals: 4,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0x00000000000000000000000000000002",
      isCanonical: false,
      isStrict: false,
    });

    expect(ethLike.formatPriceFormattedForDisplay("1897", "1897.0")).toBe("1,897.0");
    expect(ethLike.formatPriceFormatted("1897")).toBe("1,897");
  });

  it("formatSize 截到 szDecimals(2)", () => {
    expect(m.formatSize("3.999")).toBe("3.99");
  });

  it("formatSizeForDisplay 补齐 szDecimals，且 sub-lot → 补零后的 0 不抛错", () => {
    // szDecimals=2 → 最小 lot 0.01；sub-lot dust 档位经截断为 0
    expect(m.formatSize("3.999")).toBe("3.99"); // 正常值与 formatSize 一致
    expect(m.formatSize("3.9")).toBe("3.9"); // 提交语义不补零
    expect(m.formatSizeForDisplay("3.9")).toBe("3.90");
    expect(m.formatSizeForDisplay("3.999")).toBe("3.99");
    expect(m.formatSizeForDisplay("0.001")).toBe("0.00"); // 不崩
    expect(() => m.formatSize("0.001")).toThrow(RangeError); // 提交守卫仍在
  });

  it("formatApproxSize 四舍五入（与 formatSizeForDisplay 的截断分工），NaN 不外溢", () => {
    // SIGLA-141 实测：100 HYPE / 30m ⇒ 100 ÷ 61 = 1.6393，官方印 ~1.64 而非截断的 1.63。
    expect(m.formatApproxSize("1.639344")).toBe("1.64");
    expect(m.formatSizeForDisplay("1.639344")).toBe("1.63");
    expect(m.formatApproxSize("12345.6")).toBe("12,345.60");
    expect(m.formatApproxSize("abc")).toBe("0.00");
  });

  it("formatOrderBookQuoteValue 按 whole-USDC half-up 舍入并加千分位", () => {
    expect(m.formatOrderBookQuoteValue("116.96")).toBe("117");
    expect(m.formatOrderBookQuoteValue("419.52")).toBe("420");
    expect(m.formatOrderBookQuoteValue("2225.75")).toBe("2,226");
    expect(m.formatOrderBookQuoteValue("0.49")).toBe("0");
    expect(m.formatOrderBookQuoteValue("0.50")).toBe("1");
    expect(m.formatOrderBookQuoteValue("-0.49")).toBe("0");
  });
  // ADR-0134 三门方向锁：同一批半位样本喂两个门——镜像权威值恒 HALF_UP、协议量化按 side
  // 取 floor / ceil。HYPE-like szDecimals=2 → 小数位上限 6，进位由 5 sig figs 收紧；
  // 含 halfUp ≠ ceil 的行，任一门方向被改回默认值都会红。
  const priceDirectionSamples = [
    { input: "12.3455", floor: "12.345", halfUp: "12.346", ceil: "12.346" },
    { input: "12.3454", floor: "12.345", halfUp: "12.345", ceil: "12.346" },
    { input: "0.0000015", floor: "0.000001", halfUp: "0.000002", ceil: "0.000002" },
  ] as const;

  it.each(priceDirectionSamples)(
    "镜像权威值门恒 ROUND_HALF_UP：$input → $halfUp",
    ({ input, halfUp }) => {
      expect(m.formatOfficialPrice(input)).toBe(halfUp);
    },
  );

  it.each(priceDirectionSamples)("协议量化门 buy → floor：$input → $floor", ({ input, floor }) => {
    expect(m.roundToValidTick(input, "buy")).toBe(floor);
  });

  it.each(priceDirectionSamples)("协议量化门 sell → ceil：$input → $ceil", ({ input, ceil }) => {
    expect(m.roundToValidTick(input, "sell")).toBe(ceil);
  });

  it("镜像门三种形态同向：裸值 / 千分位 / 补尾零", () => {
    expect(m.formatOfficialPrice("2400.55")).toBe("2400.6");
    expect(m.formatOfficialPriceFormatted("2400.55")).toBe("2,400.6");
    expect(m.formatOfficialPriceFormattedForDisplay("2400.55", "2400.5")).toBe("2,400.6");
  });

  it("只读高价完整保留整数位（官方 testnet bundle z3）", () => {
    expect(m.formatOfficialPriceFormatted("163304.8")).toBe("163,305");
    expect(m.formatOfficialPriceFormattedForDisplay("163304.8", "163304.8")).toBe("163,305");
    expect(m.formatOfficialPrice("12")).toBe("12.000");
    expect(m.formatOfficialPrice("0.1234567")).toBe("0.12346");
    expect(m.formatOfficialPrice("")).toBe("0.000000");
    expect(m.formatOfficialPrice("abc")).toBe("0.000000");
    expect(m.formatOfficialPrice("Infinity")).toBe("Infinity");
    expect(() => m.formatOfficialPrice("0.0000001")).toThrow(RangeError);
  });

  it("toWirePrice：合法 tick 序列化、非法价抛错（ADR-0134 决策 3）", () => {
    expect(m.toWirePrice("12.345")).toBe("12.345");
    expect(m.toWirePrice("2400")).toBe("2400");
    expect(() => m.toWirePrice("12.34567")).toThrow(RangeError); // 超 5 sig figs
    expect(() => m.toWirePrice("0.00000012")).toThrow(RangeError); // 超小数位上限（6）
    expect(() => m.toWirePrice("0")).toThrow(RangeError);
    expect(() => m.toWirePrice("-1")).toThrow(RangeError);
  });

  // SIGLA-594：下单卡 ± 步进的口径。tick 随价量级变（5 sig figs 先于小数位上限收紧），
  // 与盘口 grouping 档无关。
  it("priceTick 取「小数位上限 ∧ 5 sig figs」更严的那一档", () => {
    // szDecimals=2 → 小数位上限 6；2400.5 已用满 5 sig figs ⇒ 只剩 1 位小数
    expect(m.priceTick("2400.5").toFixed()).toBe("0.1");
    // 24.005 同样 5 sig figs ⇒ 3 位小数
    expect(m.priceTick("24.005").toFixed()).toBe("0.001");
    // 量级足够小时由小数位上限封顶（6 位）
    expect(m.priceTick("0.00001234").toFixed()).toBe("0.000001");
    // 缺参照价时回退到小数位上限
    expect(m.priceTick().toFixed()).toBe("0.000001");
  });

  // SIGLA-808：输入期闸的底层校验器——精度轴纯 `szDecimals`，不受 5 sig figs 约束（与价格门相反）。
  it("isValidSizeLot：纯 szDecimals 上限", () => {
    expect(m.isValidSizeLot("0.01")).toBe(true);
    expect(m.isValidSizeLot("0.001")).toBe(false);
    const wholeLot = new SpotMarket({ ...m, szDecimals: 0 });
    expect(wholeLot.isValidSizeLot("5")).toBe(true);
    expect(wholeLot.isValidSizeLot("5.5")).toBe(false);
  });

  it("isValidPriceTick：小数位上限 ∧ 5 sig figs 取更严", () => {
    expect(m.isValidPriceTick("25.567")).toBe(true); // 5 sig figs
    expect(m.isValidPriceTick("25.5678")).toBe(false); // 6 sig figs
    expect(m.isValidPriceTick("809055")).toBe(true); // 整数恒合法（陷阱：不受 5 sig figs 约束）
  });
});

describe("SpotMarket 选择器上架谓词（镜像 HL 官方前端 market selector 的 spot 行过滤）", () => {
  const pair = (name: string, quote: string) => new SpotMarket({ ...m, name, quote });

  it("USDH 计价的 pair 不上架选择器，大小写不敏感", () => {
    expect(pair("HYPE", "USDH").isSelectorListed).toBe(false);
    expect(pair("HYPE", "usdh").isSelectorListed).toBe(false);
  });

  it("USDH 计价的 outcome token pair 同样不上架（spot 行只在 Spot / All tab 出现，官方两 tab 都不收）", () => {
    expect(pair("o1528", "USDH").isSelectorListed).toBe(false);
  });

  it("base 为 XMR1 / FXMR 的 pair 不上架选择器，大小写不敏感", () => {
    expect(pair("XMR1", "USDC").isSelectorListed).toBe(false);
    expect(pair("FXMR", "USDC").isSelectorListed).toBe(false);
    expect(pair("fxmr", "USDC").isSelectorListed).toBe(false);
  });

  it("base 黑名单不误伤前缀相近的名字", () => {
    expect(pair("XMR", "USDC").isSelectorListed).toBe(true);
    expect(pair("XMR2", "USDC").isSelectorListed).toBe(true);
  });

  it("普通 pair 上架，不在 All tab 隐藏", () => {
    expect(pair("HYPE", "USDC").isSelectorListed).toBe(true);
    expect(pair("HYPE", "USDC").isHiddenFromAllTab).toBe(false);
    expect(pair("USDH", "USDC").isSelectorListed).toBe(true);
  });

  it("base 为 PEPE 的 pair 上架但在 All tab 隐藏", () => {
    expect(pair("PEPE", "USDC").isSelectorListed).toBe(true);
    expect(pair("PEPE", "USDC").isHiddenFromAllTab).toBe(true);
  });

  it("All tab 隐藏只认 PEPE 原样（官方按 symbol 严格相等）", () => {
    expect(pair("pepe", "USDC").isHiddenFromAllTab).toBe(false);
    expect(pair("PEPE2", "USDC").isHiddenFromAllTab).toBe(false);
  });
});
