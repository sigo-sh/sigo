import { describe, expect, it } from "vitest";

import {
  countsTowardBotMinuteLimit,
  isMinuteLimitDenial,
  liveOpenBlockedUntil,
  queuedFirst,
  withBotMinuteLimitReached,
} from "./openBudget";
import type { LiveWriteOutcome, LiveWriteRequest } from "./write";

const NOW = 1_700_000_000_000;

describe("liveOpenBlockedUntil：所有者过去 60 秒的开仓类写有没有用满 Bot 每分钟额度（SIGLA-2342）", () => {
  it("没用过：额度全在，不用等", () => {
    expect(liveOpenBlockedUntil([], NOW, 10)).toBeNull();
  });

  it("用掉一部分：剩下的照发", () => {
    const spends = [
      { at: NOW - 30_000, actions: 1 },
      { at: NOW - 10_000, actions: 1 },
    ];
    expect(liveOpenBlockedUntil(spends, NOW, 3)).toBeNull();
  });

  it("用满：等最早那笔滑出 60 秒窗口（多等 1 秒余量）", () => {
    const spends = [
      { at: NOW - 40_000, actions: 1 },
      { at: NOW - 20_000, actions: 1 },
    ];
    expect(liveOpenBlockedUntil(spends, NOW, 2)).toBe(NOW - 40_000 + 60_000 + 1_000);
  });

  it("超出上限（上限被所有者调低了）：等到滑出去的够腾出一个", () => {
    const spends = [
      { at: NOW - 50_000, actions: 1 },
      { at: NOW - 40_000, actions: 1 },
      { at: NOW - 30_000, actions: 1 },
    ];
    // 上限 2、窗口里有 3 笔：前两笔都滑出去才腾得出一个
    expect(liveOpenBlockedUntil(spends, NOW, 2)).toBe(NOW - 40_000 + 60_000 + 1_000);
  });

  it("恰好 60 秒前的不算（同 Bot：只数晚于 now − 60 秒的）", () => {
    const spends = [
      { at: NOW - 60_000, actions: 1 },
      { at: NOW - 1_000, actions: 1 },
    ];
    expect(liveOpenBlockedUntil(spends, NOW, 2)).toBeNull();
  });
});

describe("countsTowardBotMinuteLimit：哪些写占 Bot 每分钟额度（SIGLA-2342，同 Bot 的只减仓豁免）", () => {
  const order = (reduceOnly: boolean): LiveWriteRequest["action"] => ({
    kind: "order",
    coin: "ETH",
    side: "buy",
    size: "1",
    type: "ioc",
    limitPx: "2000",
    reduceOnly,
  });
  it.each<[string, LiveWriteRequest["action"], boolean]>([
    ["开仓 / 加仓", order(false), true],
    ["只减仓平仓", order(true), false],
    ["撤单", { kind: "cancel", coin: "ETH", oids: [1] }, false],
    [
      "仓位止盈止损",
      { kind: "position_tpsl", coin: "ETH", tpTriggerPx: "1", slTriggerPx: null },
      false,
    ],
    [
      "追踪止损",
      { kind: "trailing_stop", coin: "ETH", retracementPx: "1", activationPx: null },
      false,
    ],
    ["调杠杆", { kind: "set_leverage", coin: "ETH", leverage: 3, isolated: true }, true],
  ])("%s → %s", (_, action, expected) => {
    expect(countsTowardBotMinuteLimit(action)).toBe(expected);
  });
});

describe("withBotMinuteLimitReached：Bot 说额度满了（SIGLA-2342）", () => {
  it("本地按现在起占满一个窗口算：满一个窗口（多等 1 秒）之前谁都不发", () => {
    const spends = withBotMinuteLimitReached([{ at: NOW - 50_000, actions: 1 }], NOW, 10);
    expect(liveOpenBlockedUntil(spends, NOW + 30_000, 10)).toBe(NOW + 61_000);
    expect(liveOpenBlockedUntil(spends, NOW + 61_000, 10)).toBeNull();
  });
});

describe("isMinuteLimitDenial：Bot 只因每分钟额度拒（SIGLA-2342：顺延重发，不算被拒）", () => {
  it.each<[string, LiveWriteOutcome, boolean]>([
    ["只有每分钟额度", { status: "denied", reasons: ["minute_action_limit"] }, true],
    [
      "还有别的拒因",
      { status: "denied", reasons: ["minute_action_limit", "daily_action_budget"] },
      false,
    ],
    ["别的拒因", { status: "denied", reasons: ["daily_action_budget"] }, false],
    ["HL 拒", { status: "rejected", cloid: "c", reason: "Insufficient margin" }, false],
    ["成交", { status: "filled", cloid: "c", oid: 1, filledSize: "1", avgPx: "1" }, false],
  ])("%s → %s", (_, outcome, expected) => {
    expect(isMinuteLimitDenial(outcome)).toBe(expected);
  });
});

describe("queuedFirst：同一时刻到点的部署先到先发（SIGLA-2342）", () => {
  it("在排队的排前面、按开始等的先后；没排队的保持原顺序", () => {
    const items = [
      { id: "a", since: null },
      { id: "b", since: NOW + 30_000 },
      { id: "c", since: null },
      { id: "d", since: NOW },
    ];
    expect(queuedFirst(items, (item) => item.since).map((item) => item.id)).toEqual([
      "d",
      "b",
      "a",
      "c",
    ]);
  });
});
