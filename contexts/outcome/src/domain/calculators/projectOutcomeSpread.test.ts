import { describe, expect, it } from "vitest";

import { projectOutcomeSpread } from "./projectOutcomeSpread";

describe("projectOutcomeSpread", () => {
  it("Yes 原始最优报价以中点为分母，复现官方 15.097%", () => {
    const metrics = projectOutcomeSpread({
      bids: [{ px: "0.79" }],
      asks: [{ px: "0.919" }],
    });
    expect(metrics.mid?.toFixed()).toBe("0.8545");
    expect(metrics.spread?.toFixed()).toBe("0.129");
    expect(metrics.spreadPct?.toFixed(3)).toBe("15.097");
    expect(metrics.spreadBps?.toFixed(3)).toBe("1509.655");
  });

  it("No 镜像报价保持同一价差，以 No 中点得出 88.660%", () => {
    const metrics = projectOutcomeSpread({ bids: [{ px: "0.081" }], asks: [{ px: "0.21" }] });
    expect(metrics.mid?.toFixed()).toBe("0.1455");
    expect(metrics.spread?.toFixed()).toBe("0.129");
    expect(metrics.spreadPct?.toFixed(3)).toBe("88.660");
  });

  it.each([
    undefined,
    { bids: [], asks: [{ px: "0.9" }] },
    { bids: [{ px: "0.8" }], asks: [] },
    { bids: [{ px: "0" }], asks: [{ px: "0" }] },
    { bids: [{ px: "-2" }], asks: [{ px: "1" }] },
    { bids: [{ px: "abc" }], asks: [{ px: "0.9" }] },
    { bids: [{ px: "0.8" }], asks: [{ px: "Infinity" }] },
  ])("缺侧、非法价格或非正中点返回全部 null：%j", (book) => {
    expect(projectOutcomeSpread(book)).toEqual({
      mid: null,
      spread: null,
      spreadPct: null,
      spreadBps: null,
    });
  });

  it("小数价差保留十进制精度", () => {
    const metrics = projectOutcomeSpread({ bids: [{ px: "0.1" }], asks: [{ px: "0.3" }] });
    expect(metrics.spread?.toFixed()).toBe("0.2");
    expect(metrics.spreadPct?.toFixed()).toBe("100");
  });
});
