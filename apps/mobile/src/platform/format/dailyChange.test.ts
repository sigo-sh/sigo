import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { type DailyChange } from "@sigla/perps";
import { PerpMarket } from "@sigla/perps/testing";
import { SpotMarket } from "@sigla/spot/testing";

import { formatDailyChange } from "./dailyChange";

const perpMarket = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

const formatPerpAbsolute = (value: BigNumber): string =>
  perpMarket.formatOfficialPriceFormattedForDisplay(value, "76.5");

function dailyChange(diff: string, ratio: string): DailyChange {
  return { diff: new BigNumber(diff), ratio: new BigNumber(ratio) };
}

describe("formatDailyChange", () => {
  it.each([
    {
      name: "正值",
      change: dailyChange("1.5", "0.02"),
      expected: { text: "+1.500 / +2.00%", tone: "long" },
    },
    {
      name: "负值",
      change: dailyChange("-1.5", "-0.02"),
      expected: { text: "-1.500 / -2.00%", tone: "short" },
    },
    {
      name: "零值",
      change: dailyChange("0", "0"),
      expected: { text: "0.000 / 0.00%", tone: "neutral" },
    },
  ])("$name 以 abs / pct 显示且符号与颜色一致", ({ change, expected }) => {
    expect(formatDailyChange(change, formatPerpAbsolute)).toEqual(expected);
  });

  it("行情未就绪时只显示单一破折号", () => {
    expect(formatDailyChange(null, formatPerpAbsolute)).toEqual({
      text: "—",
      tone: "neutral",
    });
  });

  it("spot 市场复用同一份格式化（精度由注入的 formatAbsolute 决定）", () => {
    const spotMarket = new SpotMarket({
      name: "PURR",
      tokenIdx: 1,
      assetIndex: 0,
      wsCoin: "PURR/USDC",
      szDecimals: 2,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0x1",
      isCanonical: true,
      isStrict: true,
    });
    expect(
      formatDailyChange(dailyChange("-0.0457", "-0.0099"), (value) =>
        spotMarket.formatOfficialPriceFormattedForDisplay(value, "4.6"),
      ),
    ).toEqual({ text: "-0.0457 / -0.99%", tone: "short" });
  });
});
