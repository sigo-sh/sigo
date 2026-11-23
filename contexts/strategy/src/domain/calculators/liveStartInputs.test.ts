import { describe, expect, it } from "vitest";

import {
  backtestSample,
  liveCapitalCheck,
  liveDrawdownInRange,
  liveNotional,
} from "./liveStartInputs";

// 开实盘时所有者能改的两项输入（spec §11.2，SIGLA-2053）：服务端启动预检与 App 设置步共用。期望值手算。

describe("liveNotional：单笔名义 = 初始资金 × 杠杆，一次开平 = 两倍", () => {
  it("十进制无浮点漂移", () => {
    expect(liveNotional("1000.1", 3)).toEqual({
      orderNotional: "3000.3",
      roundTripNotional: "6000.6",
    });
  });
});

describe("liveCapitalCheck：余额、单笔上限挡启动，当日额度只警告；上限读不到不判", () => {
  const limits = {
    availableUsdc: "1000",
    maxOrderNotionalUsd: "3000",
    maxDailyNotionalUsd: "6000",
  };

  it("恰好等于余额与上限：都算够", () => {
    expect(liveCapitalCheck("1000", 3, limits)).toEqual({
      orderNotional: "3000",
      roundTripNotional: "6000",
      insufficientUsdc: false,
      orderNotionalExceeded: false,
      dailyNotionalLow: false,
    });
  });

  it("多一分钱就超", () => {
    expect(liveCapitalCheck("1000.01", 3, limits)).toMatchObject({
      insufficientUsdc: true,
      orderNotionalExceeded: true,
      dailyNotionalLow: true,
    });
  });

  it("读不到的上限（null）不判", () => {
    expect(
      liveCapitalCheck("5000", 3, {
        availableUsdc: null,
        maxOrderNotionalUsd: null,
        maxDailyNotionalUsd: null,
      }),
    ).toMatchObject({
      insufficientUsdc: false,
      orderNotionalExceeded: false,
      dailyNotionalLow: false,
    });
  });
});

describe("liveDrawdownInRange：实盘回撤上限 5%–90% 含边界", () => {
  it.each([
    ["5", true],
    ["90", true],
    ["30.5", true],
    ["4.99", false],
    ["90.01", false],
    ["abc", false],
  ])("%s → %s", (value, expected) => {
    expect(liveDrawdownInRange(value)).toBe(expected);
  });
});

describe("backtestSample：开实盘时回测样本偏少（SIGLA-2271）——不到 30 笔或数据段不到 90 天，任一条即偏少", () => {
  const DAY = 86_400_000;
  const from = Date.UTC(2026, 0, 1);

  it("恰好 90 天、30 笔：不算偏少", () => {
    expect(backtestSample({ from, to: from + 90 * DAY }, 30)).toEqual({
      days: 90,
      tradeCount: 30,
      small: false,
    });
  });

  it("29 笔：偏少（数据段够长也提示）", () => {
    expect(backtestSample({ from, to: from + 400 * DAY }, 29)).toEqual({
      days: 400,
      tradeCount: 29,
      small: true,
    });
  });

  it("差一毫秒不到 90 天：偏少；天数只计满一天的", () => {
    expect(backtestSample({ from, to: from + 90 * DAY - 1 }, 120)).toEqual({
      days: 89,
      tradeCount: 120,
      small: true,
    });
  });

  it("15m 只有约 7 周历史：一律偏少", () => {
    expect(backtestSample({ from, to: from + 49 * DAY + DAY / 2 }, 80)).toEqual({
      days: 49,
      tradeCount: 80,
      small: true,
    });
  });
});
