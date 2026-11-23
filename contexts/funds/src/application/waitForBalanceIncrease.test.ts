import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { waitForIncreasedBalance } from "./waitForBalanceIncrease";

describe("waitForIncreasedBalance", () => {
  it("目标余额增加后确认到账", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(new BigNumber("1"))
      .mockResolvedValueOnce(new BigNumber("1.1"));
    await expect(
      waitForIncreasedBalance(read, new BigNumber("1"), {
        attempts: 2,
        delay: async () => undefined,
      }),
    ).resolves.toEqual(new BigNumber("1.1"));
  });

  it("读不到增加时返回 null，绝不把未知结果显示成功", async () => {
    const read = vi.fn().mockResolvedValue(new BigNumber("1"));
    await expect(
      waitForIncreasedBalance(read, new BigNumber("1"), {
        attempts: 2,
        delay: async () => undefined,
      }),
    ).resolves.toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
