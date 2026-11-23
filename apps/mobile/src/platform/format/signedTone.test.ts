import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { priceDirectionTone, signTone, trendTone } from "./signedTone";

describe("trendTone", () => {
  it.each([
    ["up", "long"],
    ["positive", "long"],
    ["down", "short"],
    ["negative", "short"],
    ["flat", "neutral"],
    ["neutral", "neutral"],
    ["muted", "neutral"],
  ] as const)("%s → %s", (trend, tone) => {
    expect(trendTone(trend)).toBe(tone);
  });
});

describe("priceDirectionTone", () => {
  it("涨跌照常着色，持平是读数不着色（不落 neutral 弱化）", () => {
    expect(priceDirectionTone("up")).toBe("long");
    expect(priceDirectionTone("down")).toBe("short");
    expect(priceDirectionTone("flat")).toBeUndefined();
  });
});

describe("signTone", () => {
  it("正 long / 负 short", () => {
    expect(signTone(new BigNumber("0.01"))).toBe("long");
    expect(signTone(new BigNumber("-3"))).toBe("short");
  });

  it("零（含 -0）/ 缺省 / 非有限值为 neutral", () => {
    expect(signTone(new BigNumber(0))).toBe("neutral");
    expect(signTone(new BigNumber(0).negated())).toBe("neutral");
    expect(signTone(undefined)).toBe("neutral");
    expect(signTone(null)).toBe("neutral");
    expect(signTone(new BigNumber(Number.NaN))).toBe("neutral");
  });

  it("显示零带内不着色，带边界起着色", () => {
    expect(signTone(new BigNumber("-0.004"), "0.005")).toBe("neutral");
    expect(signTone(new BigNumber("0.005"), "0.005")).toBe("long");
  });
});
