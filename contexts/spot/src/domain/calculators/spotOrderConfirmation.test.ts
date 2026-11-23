import { describe, expect, it } from "vitest";

import { computeTwapSchedule } from "@sigla/trading-kernel";

import { SpotMarket } from "../entities/SpotMarket";
import { summarizeSpotOrderConfirmation, type SpotConfirmableVars } from "./spotOrderConfirmation";

const market = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 1,
  wsCoin: "@1",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x01",
  isCanonical: false,
  isStrict: false,
});

const fields = { days: "0", hours: "0", minutes: "30" };

function twapVars(size: string, minutes: number): SpotConfirmableVars {
  return { kind: "twap", market, side: "buy", size, minutes, randomize: false };
}

function sizePerSuborderOf(summary: ReturnType<typeof summarizeSpotOrderConfirmation>) {
  return summary.order.kind === "twap" ? summary.order.sizePerSuborder : undefined;
}

describe("summarizeSpotOrderConfirmation · TWAP sizePerSuborder", () => {
  it.each([
    // 均分档
    { size: "6100", price: "1" },
    // min-slice 抬档：均分量 24/61 < 10 ÷ 2，每子单抬到 $10 名义值
    { size: "24", price: "2" },
  ])("与 computeTwapSchedule 同源（$size @ $price）", ({ size, price }) => {
    const twapSchedule = computeTwapSchedule(fields, { size, price });
    const summary = summarizeSpotOrderConfirmation({
      vars: twapVars(size, twapSchedule.totalMinutes),
      orderValue: null,
      feeRates: undefined,
      twapSchedule,
    });

    expect(sizePerSuborderOf(summary)?.toFixed()).toBe(twapSchedule.sizePerSuborder.toFixed());
  });

  it("时长非法 / 估不出 / 无调度 ⇒ null（不是 0）", () => {
    const invalid = computeTwapSchedule(
      { days: "0", hours: "0", minutes: "4" },
      { size: "24", price: "2" },
    );
    const empty = computeTwapSchedule(fields, { size: "" });

    for (const twapSchedule of [invalid, empty, null]) {
      const summary = summarizeSpotOrderConfirmation({
        vars: twapVars("24", 4),
        orderValue: null,
        feeRates: undefined,
        twapSchedule,
      });
      expect(sizePerSuborderOf(summary)).toBeNull();
    }
  });
});
