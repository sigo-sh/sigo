import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";

// 采集 DO 的 alarm 走 `runAlarm`（SIG-128，ADR-0330 §2 / §6）：先排后干，任一段抛错这条链都不断；`collection` 指标带容量信号。

const stub = () => env.ARCHIVE_COLLECTOR.getByName("mainnet");
type Spied = {
  drain(): Promise<unknown>;
  replaceDeployments(owner: string, report: unknown): Promise<void>;
  metrics: { collection(metric: Record<string, number>): void };
};

afterEach(() => vi.restoreAllMocks());

describe("ArchiveCollector alarm", () => {
  it("drain() 抛错：alarm 仍被拨到一分钟后（盘中检查的下一分钟），不断链", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await runInDurableObject(stub(), async (instance, state) => {
      vi.spyOn(instance as unknown as Spied, "drain").mockRejectedValue(new TypeError("boom"));
      // 拨到远处：由 runDurableObjectAlarm 强制触发一次，不被运行时自己提前跑掉。
      await state.storage.setAlarm(Date.now() + 3_600_000);
    });

    expect(await runDurableObjectAlarm(stub())).toBe(true);

    const next = await runInDurableObject(stub(), (_i, state) => state.storage.getAlarm());
    expect(next).not.toBeNull();
    expect(next! - Date.now()).toBeGreaterThan(0);
    expect(next! - Date.now()).toBeLessThanOrEqual(60_000);
  });

  it("collection 指标带 alarmMs / watchCount / deployedOwners", async () => {
    const writes: Record<string, number>[] = [];
    await runInDurableObject(stub(), async (instance, state) => {
      const spied = instance as unknown as Spied;
      vi.spyOn(spied, "drain").mockResolvedValue({ processed: 3, nextWakeAt: null });
      vi.spyOn(spied.metrics, "collection").mockImplementation((metric) => {
        writes.push(metric);
      });
      // 拨到远处：由 runDurableObjectAlarm 强制触发一次，不被运行时自己提前跑掉。
      await state.storage.setAlarm(Date.now() + 3_600_000);
    });

    await runDurableObjectAlarm(stub());

    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      processed: 3,
      watchCount: 0,
      deployedOwners: 0,
      alarmMs: expect.any(Number),
    });
  });

  it("drain 等 HL 时 RPC 注册了盘中 watch、各段都回报没活：alarm 仍在（只往前挪、永不删，SIG-52 review #2）", async () => {
    // 钉在整分后 1 秒：下一轮盘中检查（下一分钟收盘 + 2 秒结算）晚于兜底拍（+60 秒），`wakeAt` 不会动 alarm。
    // 整分取真钟一小时后：alarm 由 workerd 按真钟调度，钉在过去的时刻会被当场触发并清掉（getAlarm → null），故不能写死日期。
    const minute = (Math.floor(Date.now() / 60_000) + 60) * 60_000;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(minute + 1_000);
    await runInDurableObject(stub(), async (instance, state) => {
      const spied = instance as unknown as Spied;
      // 没有行情流：`stream_maintain` 不回报每分钟一拍，收尾只剩 watch 这一个理由要醒。
      Object.assign(instance, { stream: null, minuteStream: null });
      vi.spyOn(spied, "drain").mockImplementation(async () => {
        // 模拟 drain 的 await 期间所有者 DO 报上触发区间（replaceDeployments → wakeAt）。
        const now = Date.now();
        await spied.replaceDeployments("owner-during-drain", {
          coins: ["BTC"],
          watches: [
            {
              deploymentId: "d-1",
              coin: "BTC",
              from: now - 60_000,
              to: now + 15 * 60_000,
              below: "1",
              above: null,
              openPending: false,
            },
          ],
        });
        return { processed: 0, nextWakeAt: null };
      });
      await state.storage.setAlarm(Date.now() + 3_600_000);
    });

    expect(await runDurableObjectAlarm(stub())).toBe(true);

    const next = await runInDurableObject(stub(), (_i, state) => state.storage.getAlarm());
    vi.useRealTimers();
    expect(next).toBe(minute + 60_000 + 2_000);
  });
});
