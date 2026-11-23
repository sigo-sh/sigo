import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { outcomePositionPayoutIfWin } from "./outcomePositionValue";

describe("outcomePositionPayoutIfWin", () => {
  it("每份结算 1 quoteToken：获胜派付 = 份额", () => {
    expect(outcomePositionPayoutIfWin(new BigNumber("12")).toFixed()).toBe("12");
    expect(outcomePositionPayoutIfWin(new BigNumber("0.25")).toFixed()).toBe("0.25");
  });
});
