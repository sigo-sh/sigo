import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { PerpMarket, tickerFromAssetCtx } from "@sigla/perps/testing";
import { numberFormatConfig, type NumberFormat } from "@sigla/shared-kernel";
import { SpotMarket } from "@sigla/spot/testing";

import {
  formatDailyChange,
  formatLastPrice,
  formatMarketHeaderStats,
  toPercentString,
} from "./marketHeaderFormat";

function makeBtcMarket(): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 5,
    maxLeverage: 40,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function makeMarket(coin: string, szDecimals: number): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex: 1,
    szDecimals,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function makeSpotMarket(): SpotMarket {
  return new SpotMarket({
    name: "HYPE",
    tokenIdx: 1,
    assetIndex: 1,
    wsCoin: "@1",
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
    isCanonical: false,
    isStrict: true,
  });
}

describe("formatMarketHeaderStats", () => {
  it("按 Hyperliquid 官方展示口径对 .5/.005 边界做 ROUND_HALF_UP", () => {
    const ticker = tickerFromAssetCtx("BTC", {
      markPx: "100",
      prevDayPx: "99",
      funding: "0",
      openInterest: "1.23455",
      dayNtlVlm: "1256232.105",
      oraclePx: "64452.5",
      midPx: "100",
      premium: "0",
    });

    expect(formatMarketHeaderStats(makeBtcMarket(), ticker)).toEqual({
      mark: "100.0",
      oracle: "64,453.0",
      volume: "$1,256,232.11",
      openInterestUsd: "$123.46",
    });
  });

  it("行情未就绪时四个字段统一显示占位符", () => {
    expect(formatMarketHeaderStats(makeBtcMarket(), undefined)).toEqual({
      mark: "—",
      oracle: "—",
      volume: "—",
      openInterestUsd: "—",
    });
  });

  it("Mark 与 Oracle 按同一行情参考价补齐尾零", () => {
    const ticker = tickerFromAssetCtx("ETH", {
      markPx: "1904.0",
      prevDayPx: "1800",
      funding: "0",
      openInterest: "1",
      dayNtlVlm: "100",
      oraclePx: "1900",
      midPx: "1904.0",
      premium: "0",
    });

    expect(formatMarketHeaderStats(makeMarket("ETH", 4), ticker)).toMatchObject({
      mark: "1,904.0",
      oracle: "1,900.0",
    });
  });
});

describe("formatLastPrice", () => {
  it.each([
    { coin: "ETH", szDecimals: 4, last: "2000", reference: "1904.7", expected: "2,000.0" },
    { coin: "SOL", szDecimals: 2, last: "76.69", reference: "76.713", expected: "76.690" },
    { coin: "BTC", szDecimals: 5, last: "64260", reference: "64260", expected: "64,260" },
  ])("$coin 按价格量级而非 coin 特判展示", ({ coin, szDecimals, last, reference, expected }) => {
    expect(formatLastPrice(makeMarket(coin, szDecimals), last, reference)).toBe(expected);
  });

  // 半位样本锁方向：last 是只读镜像，按官方口径 HALF_UP（ADR-0134 门 1）；FLOOR 会分别印 2,436.2 / 64,452。
  it.each([
    { coin: "ETH", szDecimals: 4, last: "2436.25", reference: "2436.25", expected: "2,436.3" },
    { coin: "BTC", szDecimals: 5, last: "64452.5", reference: "64452.5", expected: "64,453" },
  ])("$coin 半位 $last → HALF_UP $expected", ({ coin, szDecimals, last, reference, expected }) => {
    expect(formatLastPrice(makeMarket(coin, szDecimals), last, reference)).toBe(expected);
  });
});

describe("formatDailyChange", () => {
  it.each([
    {
      name: "正值",
      diff: "10.75",
      ratio: "0.0057",
      expected: "+10.8 / +0.57%",
      className: "text-long",
    },
    {
      name: "负值",
      diff: "-10.75",
      ratio: "-0.0057",
      expected: "-10.8 / -0.57%",
      className: "text-short",
    },
    {
      name: "零值",
      diff: "0",
      ratio: "0",
      expected: "+0.0 / +0.00%",
      className: "text-foreground",
    },
    {
      name: "负零",
      diff: "-0",
      ratio: "-0",
      expected: "+0.0 / +0.00%",
      className: "text-foreground",
    },
  ])("$name 使用斜杠分隔绝对变化与百分比", ({ diff, ratio, expected, className }) => {
    expect(
      formatDailyChange(
        makeBtcMarket(),
        { diff: new BigNumber(diff), ratio: new BigNumber(ratio) },
        "100.0",
      ),
    ).toEqual({ text: expected, className });
  });

  it("行情未就绪时显示占位符", () => {
    expect(formatDailyChange(makeBtcMarket(), undefined, undefined)).toEqual({
      text: "—",
      className: "text-muted-foreground",
    });
  });

  it("日变缺失或市场未就绪时显示占位符", () => {
    const zero = { diff: new BigNumber("0"), ratio: new BigNumber("0") };
    const placeholder = { text: "—", className: "text-muted-foreground" };

    expect(formatDailyChange(makeSpotMarket(), null, "4.5678")).toEqual(placeholder);
    expect(formatDailyChange(undefined, zero, "4.5678")).toEqual(placeholder);
  });

  it.each([
    {
      diff: "0",
      ratio: "0",
      reference: "4.5678",
      text: "+0.0000 / +0.00%",
      className: "text-foreground",
    },
    {
      diff: "-0",
      ratio: "-0",
      reference: "4.5678",
      text: "+0.0000 / +0.00%",
      className: "text-foreground",
    },
    {
      diff: "26.61",
      ratio: "0.8091",
      reference: "59.5",
      text: "+26.610 / +80.91%",
      className: "text-long",
    },
    {
      diff: "-0.0457",
      ratio: "-0.0099",
      reference: "4.5678",
      text: "-0.0457 / -0.99%",
      className: "text-short",
    },
    {
      diff: "9999",
      ratio: "123.4567",
      reference: "10000",
      text: "+9,999 / +12,345.67%",
      className: "text-long",
    },
  ])(
    "Spot $diff 按 mark 参考价补尾零并保留百分比千分位",
    ({ diff, ratio, reference, text, className }) => {
      expect(
        formatDailyChange(
          makeSpotMarket(),
          { diff: new BigNumber(diff), ratio: new BigNumber(ratio) },
          reference,
        ),
      ).toEqual({ text, className });
    },
  );

  it("参考价缺失时沿用 market 最大精度 fallback", () => {
    expect(
      formatDailyChange(
        makeMarket("ETH", 4),
        { diff: new BigNumber("10"), ratio: new BigNumber("0.01") },
        undefined,
      ),
    ).toEqual({ text: "+10.00 / +1.00%", className: "text-long" });
  });
});

describe("百分比展示偏好", () => {
  const originalFormat = numberFormatConfig.get();
  afterEach(() => numberFormatConfig.set(originalFormat));

  it.each<[NumberFormat, string, string, string]>([
    ["1,234.56", "-1,234.56%", "0.0000%", "0.0700%"],
    ["1.234,56", "-1.234,56%", "0,0000%", "0,0700%"],
    ["1234,56", "-1234,56%", "0,0000%", "0,0700%"],
    ["1 234,56", "-1\u00a0234,56%", "0,0000%", "0,0700%"],
  ])("%s 保留负号、分组、零和尾零", (format, large, zero, funding) => {
    numberFormatConfig.set(format);
    expect(toPercentString(new BigNumber("-12.3456"))).toBe(large);
    expect(toPercentString(new BigNumber(0), 4)).toBe(zero);
    expect(toPercentString(new BigNumber("0.0007"), 4)).toBe(funding);
  });

  it.each<[NumberFormat, string]>([
    ["1,234.56", "-8.2 / -1,234.56%"],
    ["1.234,56", "-8,2 / -1.234,56%"],
    ["1234,56", "-8,2 / -1234,56%"],
    ["1 234,56", "-8,2 / -1\u00a0234,56%"],
  ])("%s 日变复合文本仅本地化一次", (format, text) => {
    numberFormatConfig.set(format);
    expect(
      formatDailyChange(
        makeMarket("ETH", 4),
        {
          diff: new BigNumber("-8.2"),
          ratio: new BigNumber("-12.3456"),
        },
        "2480",
      ).text,
    ).toBe(text);
  });
});
