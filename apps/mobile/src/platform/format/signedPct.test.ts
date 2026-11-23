import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { formatSignedPct } from "./signedPct";

describe("formatSignedPct", () => {
  it("正负带号，两位小数", () => {
    expect(formatSignedPct(new BigNumber("3.4949"))).toBe("+3.49%");
    expect(formatSignedPct(new BigNumber("-1.2"))).toBe("-1.20%");
  });

  it("零不带号，缺省印 --", () => {
    expect(formatSignedPct(new BigNumber("0"))).toBe("0.00%");
    expect(formatSignedPct(undefined)).toBe("--");
  });
});
