import { describe, expect, it, vi } from "vitest";

import { runAlarm, runSelfArmedAlarm, trackAlarmWrites } from "./beat";

function fakeAlarm() {
  const log: (number | null)[] = [];
  let at: number | null = null;
  return {
    log,
    get at() {
      return at;
    },
    setAlarm: (value: number) => {
      log.push(value);
      at = value;
      return Promise.resolve();
    },
    deleteAlarm: () => {
      log.push(null);
      at = null;
      return Promise.resolve();
    },
    getAlarm: () => Promise.resolve(at),
  };
}

describe("runAlarm", () => {
  it("先设兜底再干活；任一 task 抛错其余照跑；最终拨到最早下次时刻", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const storage = fakeAlarm();
    const ran: string[] = [];
    const result = await runAlarm(storage, {
      fallbackMs: 60_000,
      now: () => 1_000,
      tasks: [
        {
          name: "first",
          run: () => {
            // 干活时兜底 alarm 已经设好。
            expect(storage.log).toEqual([61_000]);
            ran.push("first");
            return 5_000;
          },
        },
        {
          name: "broken",
          run: () => {
            ran.push("broken");
            throw new RangeError("boom");
          },
        },
        {
          name: "last",
          run: () => {
            ran.push("last");
            return Promise.resolve(3_000);
          },
        },
        { name: "idle", run: () => null },
      ],
    });
    expect(ran).toEqual(["first", "broken", "last"]);
    expect(result).toEqual({
      nextAt: 3_000,
      failures: [{ task: "broken", errorClass: "RangeError" }],
    });
    expect(storage.log).toEqual([61_000, 3_000]);
  });

  it("抛错的 task 按兜底算下次：其余都没活时停在兜底", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const storage = fakeAlarm();
    const result = await runAlarm(storage, {
      fallbackMs: 60_000,
      now: () => 0,
      tasks: [
        { name: "idle", run: () => null },
        { name: "broken", run: () => Promise.reject(new Error("x")) },
      ],
    });
    expect(result.nextAt).toBe(60_000);
    // 收尾时 alarm 已是兜底：不重复写。
    expect(storage.log).toEqual([60_000]);
  });

  it("全部 task 都不需要再唤醒：撤掉 alarm", async () => {
    const storage = fakeAlarm();
    expect(
      await runAlarm(storage, {
        fallbackMs: 1,
        now: () => 0,
        tasks: [{ name: "a", run: () => null }],
      }),
    ).toEqual({ nextAt: null, failures: [] });
    expect(storage.log).toEqual([1, null]);
  });

  it("task 等 I/O 时并发 RPC 设了更早的 alarm、task 回报没活：保留并发那一个，不删", async () => {
    const storage = fakeAlarm();
    const result = await runAlarm(storage, {
      fallbackMs: 60_000,
      now: () => 1_000,
      tasks: [
        { name: "advance", run: () => null },
        {
          name: "drain",
          run: async () => {
            // 模拟 sendBatch 期间 startDeployment RPC 调 scheduleAlarm。
            await storage.setAlarm(2_000);
            return null;
          },
        },
      ],
    });
    expect(result.nextAt).toBe(2_000);
    expect(storage.at).toBe(2_000);
  });

  it("并发设的 alarm 晚于 task 回报：往前挪到 task 回报的；早于则保留并发的", async () => {
    const later = fakeAlarm();
    await runAlarm(later, {
      fallbackMs: 60_000,
      now: () => 1_000,
      tasks: [
        {
          name: "t",
          run: async () => {
            await later.setAlarm(90_000);
            return 5_000;
          },
        },
      ],
    });
    expect(later.at).toBe(5_000);
    const earlier = fakeAlarm();
    await runAlarm(earlier, {
      fallbackMs: 60_000,
      now: () => 1_000,
      tasks: [
        {
          name: "t",
          run: async () => {
            await earlier.setAlarm(3_000);
            return 5_000;
          },
        },
      ],
    });
    expect(earlier.at).toBe(3_000);
  });
});

function fakeReadableAlarm() {
  const raw = fakeAlarm();
  const tracked = trackAlarmWrites(raw);
  return {
    get at() {
      return raw.at;
    },
    get writes() {
      return tracked.writes;
    },
    setAlarm: tracked.setAlarm,
    deleteAlarm: tracked.deleteAlarm,
    getAlarm: tracked.getAlarm,
  };
}

describe("runAlarm 的 reschedule", () => {
  it("并发 RPC 按旧状态拨的 alarm 不保留，按 task 回报 + 最新状态重算拨", async () => {
    const storage = fakeAlarm();
    let state: number | null = null;
    const result = await runAlarm(storage, {
      fallbackMs: 60_000,
      now: () => 1_000,
      tasks: [
        {
          name: "drain",
          run: async () => {
            // 并发 RPC：按当时状态把 alarm 拨到 1_000（outbox 刚入表），又登记了一次 9_000 的部署推进。
            await storage.setAlarm(1_000);
            state = 9_000;
            return null;
          },
        },
      ],
      reschedule: () => state,
    });
    expect(result.nextAt).toBe(9_000);
    expect(storage.at).toBe(9_000);
  });

  it("重算抛错：按兜底，链不断", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const storage = fakeAlarm();
    const result = await runAlarm(storage, {
      fallbackMs: 60_000,
      now: () => 1_000,
      tasks: [],
      reschedule: () => {
        throw new TypeError("x");
      },
    });
    expect(result.failures).toEqual([{ task: "reschedule", errorClass: "TypeError" }]);
    expect(storage.at).toBe(61_000);
  });
});

describe("runSelfArmedAlarm", () => {
  it("干活时兜底已设；工作里改过 alarm 就保留那一个", async () => {
    const storage = fakeReadableAlarm();
    await runSelfArmedAlarm(storage, {
      name: "t",
      fallbackMs: 60_000,
      now: () => 1_000,
      run: async () => {
        expect(storage.at).toBe(61_000);
        await storage.setAlarm(9_000);
      },
    });
    expect(storage.at).toBe(9_000);
  });

  it("工作没要再醒（alarm 仍是兜底）：撤掉，不空转", async () => {
    const storage = fakeReadableAlarm();
    await runSelfArmedAlarm(storage, {
      name: "t",
      fallbackMs: 60_000,
      now: () => 1_000,
      run: () => Promise.resolve(),
    });
    expect(storage.at).toBeNull();
  });

  it("抛错：保留更早的 alarm，否则兜底", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const early = fakeReadableAlarm();
    await runSelfArmedAlarm(early, {
      name: "t",
      fallbackMs: 60_000,
      now: () => 1_000,
      run: async () => {
        await early.setAlarm(5_000);
        throw new Error("boom");
      },
    });
    expect(early.at).toBe(5_000);
    const none = fakeReadableAlarm();
    const result = await runSelfArmedAlarm(none, {
      name: "t",
      fallbackMs: 60_000,
      now: () => 1_000,
      run: () => Promise.reject(new Error("boom")),
    });
    expect(none.at).toBe(61_000);
    expect(result.failures).toHaveLength(0);
  });

  it("重挂时刻恰等于兜底（时钟没走）：按显式写记录保留，不被当成没重挂删掉", async () => {
    const storage = fakeReadableAlarm();
    await runSelfArmedAlarm(storage, {
      name: "keep_alive",
      fallbackMs: 60_000,
      now: () => 1_000,
      run: async () => {
        await storage.setAlarm(1_000 + 60_000);
      },
    });
    expect(storage.at).toBe(61_000);
  });

  it("工作里显式撤掉 alarm：不再醒", async () => {
    const storage = fakeReadableAlarm();
    await runSelfArmedAlarm(storage, {
      name: "t",
      fallbackMs: 60_000,
      now: () => 1_000,
      run: async () => {
        await storage.deleteAlarm();
      },
    });
    expect(storage.at).toBeNull();
  });
});
