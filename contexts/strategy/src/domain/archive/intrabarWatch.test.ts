import { describe, expect, it } from "vitest";

import type { ArchiveCandle } from "../value-objects/marketData";
import {
  candleFetchPlan,
  intrabarMode,
  mergeMidSample,
  sampledCoverage,
  watchTriggered,
  type IntrabarWatch,
} from "./intrabarWatch";

// 盘中检查的比对规则（spec §5「盘中止损检查」，SIGLA-1878）：采集 DO 按币集中比对各部署报上来的触发区间，只唤醒可能触发的。

const T0 = Date.UTC(2031, 2, 1, 4);
const M1 = 60_000;

function minute(time: number, low: string, high: string): ArchiveCandle {
  return { time, open: low, high, low, close: high, volume: "1" };
}

const watch: IntrabarWatch = {
  deploymentId: "d1",
  coin: "BTC",
  from: T0,
  to: T0 + 4 * 60 * M1,
  below: "80000",
  above: "90000",
  openPending: false,
};

describe("按 1m 还是 allMids", () => {
  it("每个币每分钟一次 candleSnapshot（20 权重）放得进预算就按 1m，放不进改 allMids", () => {
    expect(intrabarMode(15, 300)).toBe("candles");
    expect(intrabarMode(16, 300)).toBe("mids");
    expect(intrabarMode(5, 100)).toBe("candles");
    expect(intrabarMode(6, 100)).toBe("mids");
  });
});

describe("触发：这根里任何一分钟碰到区间就唤醒", () => {
  it("最低价 ≤ 下沿或最高价 ≥ 上沿（碰到即算，按十进制比较）", () => {
    expect(watchTriggered(watch, [minute(T0, "80001", "89999")])).toBe(false);
    expect(
      watchTriggered(watch, [minute(T0, "80001", "85000"), minute(T0 + M1, "80000", "85000")]),
    ).toBe(true);
    expect(watchTriggered(watch, [minute(T0, "85000", "90000.0")])).toBe(true);
    expect(watchTriggered({ ...watch, below: null }, [minute(T0, "1", "85000")])).toBe(false);
  });

  it("这根之外的分钟不算；开盘待定的有一分钟就唤醒（由所有者算出区间）", () => {
    expect(watchTriggered(watch, [minute(T0 - M1, "1", "1")])).toBe(false);
    expect(watchTriggered(watch, [minute(watch.to, "1", "1")])).toBe(false);
    const pending = { ...watch, below: null, above: null, openPending: true };
    expect(watchTriggered(pending, [])).toBe(false);
    expect(watchTriggered(pending, [minute(T0, "85000", "85000")])).toBe(true);
  });
});

describe("allMids 采样合成 1m", () => {
  it("同一分钟：开盘取第一笔，最高 / 最低 / 收盘跟着采样走；新的一分钟另起一根", () => {
    const first = mergeMidSample(null, T0, "100");
    expect(first).toEqual({
      time: T0,
      open: "100",
      high: "100",
      low: "100",
      close: "100",
      volume: "0",
    });
    const next = mergeMidSample(mergeMidSample(first, T0, "103.5"), T0, "99");
    expect(next).toEqual({
      time: T0,
      open: "100",
      high: "103.5",
      low: "99",
      close: "99",
      volume: "0",
    });
    expect(mergeMidSample(next, T0 + M1, "98")).toEqual({
      time: T0 + M1,
      open: "98",
      high: "98",
      low: "98",
      close: "98",
      volume: "0",
    });
  });

  it("收录到哪：接着上一分钟采样就延续，中间断了一分钟以上就从这一分钟重新算起", () => {
    expect(sampledCoverage(null, T0)).toEqual({ from: T0, through: T0 });
    expect(sampledCoverage({ from: T0, through: T0 }, T0 + M1)).toEqual({
      from: T0,
      through: T0 + M1,
    });
    expect(sampledCoverage({ from: T0, through: T0 + M1 }, T0 + M1)).toEqual({
      from: T0,
      through: T0 + M1,
    });
    expect(sampledCoverage({ from: T0, through: T0 + M1 }, T0 + 3 * M1)).toEqual({
      from: T0 + 3 * M1,
      through: T0 + 3 * M1,
    });
  });
});

describe("按 1m 拉：从哪拉起", () => {
  const now = T0 + 30 * M1;

  it("没收录过 / 收录的接不上要的起点 → 从要的起点拉，收录从那里重新算起", () => {
    expect(candleFetchPlan(null, T0, now)).toEqual({ fetchFrom: T0, coverageFrom: T0 });
    expect(candleFetchPlan({ from: T0 - 90 * M1, through: T0 - 30 * M1 }, T0, now)).toEqual({
      fetchFrom: T0,
      coverageFrom: T0,
    });
    expect(candleFetchPlan({ from: T0 + M1, through: T0 + 9 * M1 }, T0, now)).toEqual({
      fetchFrom: T0,
      coverageFrom: T0,
    });
  });

  it("已经收录到某一分钟 → 从那里接着拉；已经收录到当前这一分钟 → 不用拉", () => {
    expect(candleFetchPlan({ from: T0 - 60 * M1, through: T0 + 10 * M1 }, T0, now)).toEqual({
      fetchFrom: T0 + 10 * M1,
      coverageFrom: T0 - 60 * M1,
    });
    expect(candleFetchPlan({ from: T0, through: now }, T0, now + 59_000)).toBeNull();
  });
});
