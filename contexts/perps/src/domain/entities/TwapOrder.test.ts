import BigNumber from "bignumber.js";
import { describe, expect, test } from "vitest";

import { twapOrderFromActive, twapOrderFromHistoryEntry } from "./TwapOrder";

const ACTIVE = {
  twapId: 7,
  state: {
    coin: "ETH",
    side: "buy" as const,
    sz: "1",
    executedSz: "0.0076",
    executedNtl: "13.1244",
    minutes: 60,
    randomize: true,
    reduceOnly: false,
    timestamp: 1_700_000_000_000,
  },
};

describe("twapOrderFromActive", () => {
  test("归一化 Active 状态：coin/side/量/twapId，状态恒 activated", () => {
    const o = twapOrderFromActive(ACTIVE);
    expect(o.coin).toBe("ETH");
    expect(o.isBuy).toBe(true);
    expect(o.twapId).toBe(7);
    expect(o.size.toString()).toBe("1");
    expect(o.executedSize.toString()).toBe("0.0076");
    expect(o.totalMinutes).toBe(60);
    expect(o.randomize).toBe(true);
    expect(o.reduceOnly).toBe(false);
    expect(o.startTime).toBe(1_700_000_000_000);
    expect(o.status).toBe("activated");
  });

  test("均价 = executedNtl ÷ executedSz（BigNumber 派生，HL 无此字段）", () => {
    const o = twapOrderFromActive(ACTIVE);
    // 13.1244 / 0.0076 = 1726.894...
    expect(o.averagePrice).toBeInstanceOf(BigNumber);
    expect(o.averagePrice?.toFixed(1)).toBe("1726.9");
    expect(o.hasExecution).toBe(true);
  });

  test("未成交（executedSz=0）→ 均价 undefined、hasExecution=false", () => {
    const o = twapOrderFromActive({
      ...ACTIVE,
      state: { ...ACTIVE.state, executedSz: "0", executedNtl: "0" },
    });
    expect(o.averagePrice).toBeUndefined();
    expect(o.hasExecution).toBe(false);
  });

  test("side=sell → isBuy=false", () => {
    const o = twapOrderFromActive({ ...ACTIVE, state: { ...ACTIVE.state, side: "sell" } });
    expect(o.isBuy).toBe(false);
  });
});

describe("twapOrderFromHistoryEntry", () => {
  test("归一化 History 条目：创建时间 + 终态状态 + twapId", () => {
    const o = twapOrderFromHistoryEntry({
      time: 1_700_000_123_456,
      state: ACTIVE.state,
      status: "terminated",
      twapId: 9,
    });
    expect(o.status).toBe("terminated");
    expect(o.statusLabel).toBe("Terminated");
    expect(o.createdTime).toBe(1_700_000_123_456);
    expect(o.twapId).toBe(9);
  });

  test("error 状态带描述", () => {
    const o = twapOrderFromHistoryEntry({
      time: 1_700_000_123_456,
      state: ACTIVE.state,
      status: "error",
      errorDescription: "insufficient margin",
    });
    expect(o.status).toBe("error");
    expect(o.statusLabel).toBe("Error");
    expect(o.errorDescription).toBe("insufficient margin");
  });

  test("statusLabel 大写映射", () => {
    const mk = (status: "finished" | "activated" | "terminated") =>
      twapOrderFromHistoryEntry({ time: 1, state: ACTIVE.state, status }).statusLabel;
    expect(mk("finished")).toBe("Finished");
    expect(mk("activated")).toBe("Activated");
    expect(mk("terminated")).toBe("Terminated");
  });
});

describe("TwapOrder 触发价 / 止价与新增状态（SIGLA-834）", () => {
  test("triggerPx / stopPx 转成 BigNumber；缺省时为 undefined", () => {
    const withTrigger = twapOrderFromHistoryEntry({
      time: 1,
      state: { ...ACTIVE.state, triggerPx: "2473.6", stopPx: "2473.7" },
      status: "waitingForTrigger",
    });
    expect(withTrigger.triggerPrice?.toString()).toBe("2473.6");
    expect(withTrigger.stopPrice?.toString()).toBe("2473.7");

    const plain = twapOrderFromHistoryEntry({ time: 1, state: ACTIVE.state, status: "finished" });
    expect(plain.triggerPrice).toBeUndefined();
    expect(plain.stopPrice).toBeUndefined();
  });

  test("waitingForTrigger / stopped / unknown 的 statusLabel", () => {
    const mk = (status: "waitingForTrigger" | "stopped" | "unknown") =>
      twapOrderFromHistoryEntry({ time: 1, state: ACTIVE.state, status }).statusLabel;
    expect(mk("waitingForTrigger")).toBe("Untriggered");
    expect(mk("stopped")).toBe("Stopped");
    expect(mk("unknown")).toBe("Unknown");
  });
});

describe("TwapOrder.isWaitingForTrigger（SIGLA-1132）", () => {
  const history = (status: "activated" | "waitingForTrigger" | "stopped") =>
    twapOrderFromHistoryEntry({ time: 1, state: ACTIVE.state, status });

  test("Active：带 trigger → true；无 trigger → false", () => {
    const withTrigger = twapOrderFromActive({
      ...ACTIVE,
      state: { ...ACTIVE.state, triggerPx: "128.07" },
    });
    expect(withTrigger.isWaitingForTrigger).toBe(true);
    expect(twapOrderFromActive(ACTIVE).isWaitingForTrigger).toBe(false);
  });

  test("History：仅 waitingForTrigger → true", () => {
    expect(history("waitingForTrigger").isWaitingForTrigger).toBe(true);
    expect(history("activated").isWaitingForTrigger).toBe(false);
    expect(history("stopped").isWaitingForTrigger).toBe(false);
  });
});
