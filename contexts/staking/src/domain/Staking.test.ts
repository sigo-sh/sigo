import { describe, expect, it } from "vitest";

import {
  DEFAULT_STATS_BUCKET,
  HYPE_WEI_DECIMALS,
  SELECTABLE_STATS_BUCKETS,
  STAKING_WITHDRAWAL_WINDOW_MS,
  type StakingTransferIntent,
  type TokenDelegateIntent,
} from "./Staking";

describe("Staking 协议常量", () => {
  it("默认统计窗口是 week —— 官方 Validator Performance 表默认 7D,不是 24h", () => {
    expect(DEFAULT_STATS_BUCKET).toBe("week");
    expect(SELECTABLE_STATS_BUCKETS).toEqual(["day", "week", "month"]);
  });

  it("提取队列窗口 = 7 天;HYPE wei 精度 = 8", () => {
    expect(STAKING_WITHDRAWAL_WINDOW_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(HYPE_WEI_DECIMALS).toBe(8);
  });
});

describe("写意图形态", () => {
  it("意图承载十进制 HYPE,wei 换算留给 domain/stakingWei", () => {
    const delegate: TokenDelegateIntent = {
      validator: "0x1234567890123456789012345678901234567890",
      hype: "1.5",
      isUndelegate: false,
    };
    const transfer: StakingTransferIntent = { hype: "2.5", toStaking: true };

    expect(delegate.hype).toBe("1.5");
    expect(transfer.toStaking).toBe(true);
  });
});
