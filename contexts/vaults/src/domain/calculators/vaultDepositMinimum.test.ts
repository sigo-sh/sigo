import { describe, expect, it } from "vitest";

import type { VaultPortfolioSnapshot } from "../Vault";
import { vaultDepositMinimumUsd } from "./vaultDepositMinimum";

function snapshot(
  range: VaultPortfolioSnapshot["range"],
  values: readonly string[],
): VaultPortfolioSnapshot {
  return {
    range,
    accountValueHistory: values.map((value, timestamp) => ({ timestamp, value })),
    pnlHistory: [],
    volumeUsd: "0",
  };
}

describe("vaultDepositMinimumUsd", () => {
  it.each(["0", "99999999.99", "100000000"])("day 当前账户价值 %s 的最低额为5", (value) => {
    expect(vaultDepositMinimumUsd({ portfolio: [snapshot("day", [value])] }).toFixed()).toBe("5");
  });
  it("严格超过一亿美元才取10，使用day最后点而非其它范围或最大点", () => {
    expect(
      vaultDepositMinimumUsd({ portfolio: [snapshot("day", ["0", "100000000.01"])] }).toFixed(),
    ).toBe("10");
    expect(
      vaultDepositMinimumUsd({
        portfolio: [
          snapshot("day", ["100000001", "100000000"]),
          snapshot("allTime", ["200000000"]),
        ],
      }).toFixed(),
    ).toBe("5");
  });
  it.each([
    { portfolio: [] },
    { portfolio: [snapshot("day", [])] },
    { portfolio: [snapshot("week", ["200000000"])] },
  ])("没有day最后点沿官方默认5", ({ portfolio }) => {
    expect(vaultDepositMinimumUsd({ portfolio }).toFixed()).toBe("5");
  });
});
