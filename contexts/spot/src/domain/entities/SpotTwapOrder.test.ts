import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { SpotTwapActive, SpotTwapHistoryEntry } from "../account/SpotAccountDto";
import {
  spotTwapFillFromDto,
  spotTwapOrderFromActive,
  spotTwapOrderFromHistoryEntry,
} from "./SpotTwapOrder";

const state = {
  coin: "@107",
  side: "buy" as const,
  sz: "40",
  executedSz: "10",
  executedNtl: "250",
  minutes: 30,
  randomize: true,
  timestamp: 1_760_000_000_000,
};

const active: SpotTwapActive = { twapId: 91, state };

describe("SpotTwapOrder", () => {
  it("从 Active 订阅项构造：状态恒 activated，带权威 twapId", () => {
    const twap = spotTwapOrderFromActive(active);

    expect(twap.twapId).toBe(91);
    expect(twap.status).toBe("activated");
    expect(twap.coin).toBe("@107");
    expect(twap.isBuy).toBe(true);
    expect(twap.size).toEqual(new BigNumber(40));
    expect(twap.totalMinutes).toBe(30);
    expect(twap.randomize).toBe(true);
  });

  it("均价 = 已成交名义 ÷ 已成交量", () => {
    const twap = spotTwapOrderFromActive(active);

    expect(twap.hasExecution).toBe(true);
    expect(twap.averagePrice).toEqual(new BigNumber(25));
  });

  it("未成交时无均价（UI 显 —）", () => {
    const twap = spotTwapOrderFromActive({
      twapId: 92,
      state: { ...state, executedSz: "0", executedNtl: "0" },
    });

    expect(twap.hasExecution).toBe(false);
    expect(twap.averagePrice).toBeUndefined();
  });

  it("从 History 条目构造：带终态 / 创建时间 / 错误描述", () => {
    const entry: SpotTwapHistoryEntry = {
      time: 1_760_000_100_000,
      state,
      status: "error",
      errorDescription: "Insufficient balance",
      twapId: 93,
    };

    const twap = spotTwapOrderFromHistoryEntry(entry);

    expect(twap.status).toBe("error");
    expect(twap.statusLabel).toBe("Error");
    expect(twap.createdTime).toBe(1_760_000_100_000);
    expect(twap.errorDescription).toBe("Insufficient balance");
    expect(twap.twapId).toBe(93);
  });
});

describe("SpotTwapFill", () => {
  const fill = {
    twapId: 91,
    tid: 7,
    oid: 5,
    coin: "@107",
    side: "buy" as const,
    px: "25",
    sz: "2",
    timestamp: 1_760_000_050_000,
    fee: "0.01",
    feeToken: "USDC",
    hash: `0x${"0".repeat(64)}`,
  };

  it("全 0 的 TWAP 子单 hash 不当普通交易哈希", () => {
    expect(spotTwapFillFromDto(fill).hasTxHash).toBe(false);
  });

  it("真实 hash 才认作可跳转的交易哈希", () => {
    expect(spotTwapFillFromDto({ ...fill, hash: `0x${"a".repeat(64)}` }).hasTxHash).toBe(true);
  });

  it("成交额 = 价格 × 数量（BigNumber 派生）", () => {
    const projected = spotTwapFillFromDto(fill);

    expect(projected.notional).toEqual(new BigNumber(50));
    expect(projected.price).toEqual(new BigNumber(25));
    expect(projected.size).toEqual(new BigNumber(2));
  });
});
