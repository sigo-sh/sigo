import { describe, expect, it } from "vitest";

import { sumVaultAllTimePnl } from "./vaultAllTimePnl";

describe("sumVaultAllTimePnl", () => {
  it("带符号求和：盈亏相抵", () => {
    expect(sumVaultAllTimePnl(["100.5", "-30.25"]).toFixed()).toBe("70.25");
  });

  it("整体为负", () => {
    expect(sumVaultAllTimePnl(["-5", "-1.5"]).toFixed()).toBe("-6.5");
  });

  it("null followerState 计 0；空列表 = 0", () => {
    expect(sumVaultAllTimePnl([null, "2"]).toFixed()).toBe("2");
    expect(sumVaultAllTimePnl([]).toFixed()).toBe("0");
  });
});
