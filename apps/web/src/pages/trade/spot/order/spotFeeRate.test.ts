import { describe, expect, it } from "vitest";

import { formatSpotFeeRate, formatSpotFeeRatePair } from "./spotFeeRate";

describe("formatSpotFeeRate", () => {
  it("0-1 ratio → 官方四位小数百分比", () => {
    expect(formatSpotFeeRate("0.00045")).toBe("0.0450%");
    expect(formatSpotFeeRate("0.00015")).toBe("0.0150%");
    expect(formatSpotFeeRate("0.0007")).toBe("0.0700%");
  });

  it("缺档 / 非数字印 --，不伪造 0%", () => {
    expect(formatSpotFeeRate(undefined)).toBe("--");
    expect(formatSpotFeeRate("")).toBe("--");
    expect(formatSpotFeeRate("abc")).toBe("--");
    expect(formatSpotFeeRate("0")).toBe("0.0000%");
  });
});

describe("formatSpotFeeRatePair", () => {
  it("taker / maker 拼成官方那一行", () => {
    expect(formatSpotFeeRatePair({ takerRate: "0.00045", makerRate: "0.00015" })).toBe(
      "0.0450% / 0.0150%",
    );
  });

  it("费率未到时两侧各自占位", () => {
    expect(formatSpotFeeRatePair({})).toBe("-- / --");
  });
});
