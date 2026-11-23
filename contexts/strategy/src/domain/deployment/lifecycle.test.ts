import { describe, expect, it } from "vitest";

import {
  DORMANT_AFTER_MS,
  drawdownBreached,
  isOwnerDormant,
  liveDeploymentCount,
  nextPeakEquity,
} from "./lifecycle";

// 回撤上限与休眠的判定（spec §5，SIGLA-1879）：权益、百分比都是十进制字符串，全程 BigNumber。

describe("回撤上限：(最高权益 − 当前权益) ÷ 最高权益 ≥ 上限%", () => {
  it("正好到上限算触到；差一点不算", () => {
    expect(drawdownBreached("10000", "9800", "2")).toBe(true);
    expect(drawdownBreached("10000", "9800.01", "2")).toBe(false);
    expect(drawdownBreached("10000", "10500", "2")).toBe(false);
  });

  it("十进制精确比较：JS number 下 0.3 − 0.1 − 0.2 ≠ 0 的那类漂移不会让边界判错", () => {
    // 0.3 的 1/3 回撤恰好是 33.333…%：BigNumber 的除法按精度截断，边界两侧各取一个确定的值。
    expect(drawdownBreached("0.3", "0.2", "33.33")).toBe(true);
    expect(drawdownBreached("0.3", "0.2", "33.34")).toBe(false);
    // 0.1 + 0.2 在 number 里是 0.30000000000000004：字符串进 BigNumber 后回撤正好为 0。
    expect(drawdownBreached("0.3", "0.30", "0.0000001")).toBe(false);
    expect(drawdownBreached("1000.1", "980.098", "2")).toBe(true);
  });

  it("最高权益不为正（已经亏光）不判，交给强平", () => {
    expect(drawdownBreached("0", "-5", "10")).toBe(false);
  });

  it("最高权益只升不降", () => {
    expect(nextPeakEquity("10000", "10000.5")).toBe("10000.5");
    expect(nextPeakEquity("10000.5", "9000")).toBe("10000.5");
  });
});

describe("所有者休眠：最近一次用 App 超过 30 天", () => {
  const now = Date.UTC(2026, 10, 2);
  it("正好 30 天算休眠；不到不算；不知道（null）不算", () => {
    expect(isOwnerDormant(now - DORMANT_AFTER_MS, now)).toBe(true);
    expect(isOwnerDormant(now - DORMANT_AFTER_MS + 1, now)).toBe(false);
    expect(isOwnerDormant(null, now)).toBe(false);
  });
});

describe("liveDeploymentCount：实盘部署数（SIGLA-2152）", () => {
  it("只数实盘的；调用方给的是活跃（运行中 + 暂停中）的部署", () => {
    expect(liveDeploymentCount([{ mode: "live" }, { mode: "paper" }, { mode: "live" }])).toBe(2);
    expect(liveDeploymentCount([])).toBe(0);
  });
});
