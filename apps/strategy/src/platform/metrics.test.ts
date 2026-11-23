import { describe, expect, it } from "vitest";

import { botHlRequestPoint, EgressColo, StrategyMetrics, type MetricsSink } from "./metrics";

// 运营指标的列位（SIGLA-1886，spec §9）：strategy 自己的 dataset 五类事件；往 Bot 同环境 dataset 写的 `hl_request` 与 Bot
// `apps/bot/src/platform/metrics.ts` 同列位（ADR-0231 §3：Bot 的红线 cron 按 blob3 = colo、double1 = 权重、double3 = 是否 429 合并判定）。

type Point = Parameters<MetricsSink["writeDataPoint"]>[0];

function recordingSink() {
  const points: Point[] = [];
  return { points, sink: { writeDataPoint: (point: Point) => points.push(point) } };
}

describe("StrategyMetrics", () => {
  it("五类事件按列位写，index 为所有者（采集为固定值）", () => {
    const { points, sink } = recordingSink();
    const owner = new StrategyMetrics(sink, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    owner.evaluation({ outcome: "script_error", durationMs: 12 });
    owner.sandboxTrace({
      tier: "evaluate",
      outcome: "exceededCpu",
      method: "step",
      cpuMs: 2199,
      wallMs: 2333,
    });
    owner.sandboxWorker({ tier: "backtest" });
    owner.backtest({ status: "completed", reused: true, durationMs: 340 });
    new StrategyMetrics(sink, "collector").collection({
      processed: 37,
      hlWeight: 820,
      laggingCoins: 1,
      maxLagBars: 3,
      gaps: 2,
      lagMs: 540_000,
      alarmMs: 1_800,
      watchCount: 42,
      deployedOwners: 7,
    });

    const owners = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"];
    expect(points).toEqual([
      { indexes: owners, blobs: ["evaluation", "script_error"], doubles: [12] },
      {
        indexes: owners,
        blobs: ["sandbox_trace", "evaluate", "exceededCpu", "step"],
        doubles: [2199, 2333],
      },
      { indexes: owners, blobs: ["sandbox_worker", "backtest"], doubles: [1] },
      { indexes: owners, blobs: ["backtest", "completed"], doubles: [340, 1] },
      {
        indexes: ["collector"],
        blobs: ["collection"],
        doubles: [37, 820, 1, 3, 2, 540_000, 1_800, 42, 7],
      },
    ]);
  });

  it("没绑 dataset / 写入抛错：吞掉，不把业务打挂", () => {
    expect(() =>
      new StrategyMetrics(undefined, "x").evaluation({ outcome: "ok", durationMs: 1 }),
    ).not.toThrow();
    const broken: MetricsSink = {
      writeDataPoint: () => {
        throw new Error("AE down");
      },
    };
    expect(() =>
      new StrategyMetrics(broken, "x").sandboxWorker({ tier: "evaluate" }),
    ).not.toThrow();
  });
});

describe("botHlRequestPoint：与 Bot 的 hl_request 同列位", () => {
  it("blobs = [hl_request, endpoint, colo]、doubles = [weight, status, is429]、index 固定 strategy", () => {
    expect(
      botHlRequestPoint("SJC", { endpoint: "candleSnapshot", weight: 23, status: 200 }),
    ).toEqual({
      indexes: ["strategy"],
      blobs: ["hl_request", "candleSnapshot", "SJC"],
      doubles: [23, 200, 0],
    });
    expect(botHlRequestPoint("unknown", { endpoint: "meta", weight: 20, status: 429 })).toEqual({
      indexes: ["strategy"],
      blobs: ["hl_request", "meta", "unknown"],
      doubles: [20, 429, 1],
    });
  });
});

describe("EgressColo：DO 的出口 colo（同 Bot，经 1.1.1.1/cdn-cgi/trace）", () => {
  it("探到之前记 unknown；探到之后缓存", async () => {
    let calls = 0;
    const colo = new EgressColo(() => {
      calls += 1;
      return Promise.resolve(new Response("fl=1\ncolo=SJC\nip=1.2.3.4\n"));
    });
    expect(colo.current()).toBe("unknown");
    await colo.probe();
    expect(colo.current()).toBe("SJC");
    await colo.probe();
    expect(calls).toBe(1);
  });

  it("探测失败：仍记 unknown，不抛", async () => {
    const colo = new EgressColo(() => Promise.reject(new Error("599")));
    await expect(colo.probe()).resolves.toBeUndefined();
    expect(colo.current()).toBe("unknown");
  });
});
