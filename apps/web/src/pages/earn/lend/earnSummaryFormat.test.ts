import BigNumber from "bignumber.js";

import { formatEarnUsd } from "./earnSummaryFormat";

describe("Earn summary formatting", () => {
  it("宽屏金额保留两位且 ROUND_HALF_UP；compact 同官方 notation compact、最多 1 位小数", () => {
    const value = new BigNumber("10.00570775");

    expect(formatEarnUsd(value, "desktop", "en-US")).toBe("$10.01");
    expect(formatEarnUsd(value, "compact", "en-US")).toBe("$10");
    expect(formatEarnUsd(new BigNumber("10.08"), "compact", "en-US")).toBe("$10.1");
    expect(formatEarnUsd(new BigNumber("1234.5"), "compact", "en-US")).toBe("$1.2K");
    expect(formatEarnUsd(new BigNumber(0), "desktop", "en-US")).toBe("$0.00");
    expect(formatEarnUsd(new BigNumber(0), "compact", "en-US")).toBe("$0");
  });

  it("unknown 显示 --", () => {
    expect(formatEarnUsd(undefined, "desktop", "en-US")).toBe("--");
  });
});
