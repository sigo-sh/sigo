import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  countdownText,
  multiplierText,
  remainingMs,
  settlementCountdownText,
  volumeText,
} from "./outcomesPageViewModel";

describe("Outcome browse view model", () => {
  it("倍数 2dp 带 x、缺失显示 —；24h 量整数美元带千分位（同官方卡片）", () => {
    expect(multiplierText(new BigNumber(1).div("0.82"))).toBe("1.22x");
    expect(multiplierText(new BigNumber(1).div("0.0009"))).toBe("1,111.11x");
    expect(multiplierText(undefined)).toBe("—");
    expect(volumeText(new BigNumber("1284503.4"))).toBe("$1,284,503");
    expect(volumeText(new BigNumber("165.5"))).toBe("$166");
    expect(volumeText(new BigNumber("0"))).toBe("$0");
  });

  it("recurring 倒计时保留秒、到期归零，缺结算时刻保持缺失", () => {
    expect(countdownText(522_000)).toBe("8m 42s");
    expect(countdownText(51_720_000)).toBe("14h 22m 0s");
    expect(countdownText(2_851_200_000)).toBe("33d 0h 0m 0s");
    expect(countdownText(999)).toBe("0s");
    expect(countdownText(3_600_000)).toBe("1h 0m 0s");
    expect(remainingMs(1_000, 2_000)).toBe(0);
    expect(remainingMs(undefined, 0)).toBeNull();
  });

  it("browse 卡片倒计时按紧凑档（与 mobile 同口径），到期 / 缺时刻不画", () => {
    expect(settlementCountdownText(42 * 60_000)).toBe("42m");
    expect(settlementCountdownText(72 * 60_000)).toBe("1h 12m");
    expect(settlementCountdownText(3 * 3_600_000)).toBe("3h");
    expect(settlementCountdownText(28 * 3_600_000)).toBe("1d 4h");
    expect(settlementCountdownText(3 * 86_400_000)).toBe("3d");
    expect(settlementCountdownText(0)).toBeUndefined();
    expect(settlementCountdownText(-1)).toBeUndefined();
    expect(settlementCountdownText(Number.NaN)).toBeUndefined();
  });
});
