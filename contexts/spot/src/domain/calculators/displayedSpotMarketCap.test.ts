import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  displayedSpotMarketCap,
  EMPTY_SPOT_MARKET_CAP_OVERRIDES,
  spotMarketCapOverrideOf,
} from "./displayedSpotMarketCap";

const cap = (value: string) => new BigNumber(value);

describe("displayedSpotMarketCap", () => {
  it("没有覆盖：上限内的自算值原样展示，恰好 1e11 也展示", () => {
    expect(
      displayedSpotMarketCap("HYPE", cap("2000"), EMPTY_SPOT_MARKET_CAP_OVERRIDES)?.toString(),
    ).toBe("2000");
    expect(
      displayedSpotMarketCap("LIMIT", cap("1e11"), EMPTY_SPOT_MARKET_CAP_OVERRIDES)?.toFixed(),
    ).toBe("100000000000");
  });

  it("超过 1e11 上限 ⇒ 不显示", () => {
    expect(
      displayedSpotMarketCap("OVER", cap("100000000000.00000001"), EMPTY_SPOT_MARKET_CAP_OVERRIDES),
    ).toBeNull();
  });

  it("官方隐藏名单 ⇒ 不显示", () => {
    expect(displayedSpotMarketCap("PENGU", cap("10"), EMPTY_SPOT_MARKET_CAP_OVERRIDES)).toBeNull();
  });

  it("覆盖值优先于隐藏名单与上限；键按大写比", () => {
    const overrides = new Map([
      ["AXL", cap("1234500000")],
      ["OVER", cap("7")],
    ]);
    expect(displayedSpotMarketCap("AXL", cap("10"), overrides)?.toString()).toBe("1234500000");
    expect(displayedSpotMarketCap("over", cap("1e12"), overrides)?.toString()).toBe("7");
    expect(spotMarketCapOverrideOf("axl", overrides)?.toString()).toBe("1234500000");
  });

  it("ctx 未到（自算值缺失）且无覆盖 ⇒ 不显示", () => {
    expect(displayedSpotMarketCap("HYPE", null, EMPTY_SPOT_MARKET_CAP_OVERRIDES)).toBeNull();
  });
});
