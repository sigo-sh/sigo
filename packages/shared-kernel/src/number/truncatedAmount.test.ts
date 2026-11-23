import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { formatTruncatedAmount } from "./truncatedAmount";

describe("formatTruncatedAmount", () => {
  it("fixed：向下截断并补零到定长，带千分位", () => {
    expect(formatTruncatedAmount(new BigNumber("1234.56789"), 4)).toBe("1,234.5678");
    expect(formatTruncatedAmount(new BigNumber("2"), 3)).toBe("2.000");
  });

  it("trimmed：向下截断后去尾零", () => {
    expect(formatTruncatedAmount(new BigNumber("1234.50009"), 3, "trimmed")).toBe("1,234.5");
  });

  it("负数同样向零截断", () => {
    expect(formatTruncatedAmount(new BigNumber("-0.129"), 2)).toBe("-0.12");
  });
});
