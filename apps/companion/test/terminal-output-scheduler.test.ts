import {
  decodeDownstreamRecord,
  TerminalRecordReader,
  type DownstreamRecord,
} from "@sigo/terminals/contract";
import { describe, expect, test, vi } from "vitest";

import { TerminalOutputScheduler } from "../src/terminal-output-scheduler.ts";

const CHUNK = 64 * 1024;
const HIGH_WATER = 1024 * 1024;
const BULK_HIGH_WATER = 64 * 1024;

function createHarness() {
  const reader = new TerminalRecordReader(decodeDownstreamRecord);
  const records: DownstreamRecord[] = [];
  const sends: { byteLength: number; records: DownstreamRecord[] }[] = [];
  let pending = 0;
  let holdAck = false;
  const drainWaiters: (() => void)[] = [];

  const scheduler = new TerminalOutputScheduler({
    send(bytes) {
      const batch = reader.push(bytes);
      records.push(...batch);
      sends.push({ byteLength: bytes.byteLength, records: batch });
      if (holdAck) pending += bytes.byteLength;
      return pending;
    },
    drained() {
      if (pending === 0) return Promise.resolve();
      return new Promise<void>((resolve) => drainWaiters.push(resolve));
    },
    highWaterBytes: HIGH_WATER,
    bulkHighWaterBytes: BULK_HIGH_WATER,
  });

  return {
    scheduler,
    records,
    sends,
    get pending() {
      return pending;
    },
    setPending(next: number) {
      pending = next;
    },
    setHoldAck(next: boolean) {
      holdAck = next;
    },
    drain() {
      pending = 0;
      for (const resolve of drainWaiters.splice(0)) resolve();
    },
    outputHex(mountId: number) {
      return Buffer.concat(
        records.flatMap((record) =>
          record.kind === "output" && record.mountId === mountId ? [record.data] : [],
        ),
      ).toString("hex");
    },
    outputBytes(mountId: number) {
      return records.reduce(
        (sum, record) =>
          record.kind === "output" && record.mountId === mountId
            ? sum + record.data.byteLength
            : sum,
        0,
      );
    },
  };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

describe("TerminalOutputScheduler 边界与公平性（SIGO-323）", () => {
  test("刷屏触及高水位期间，聚焦挂载连续到达第 2 个小包进入微批窗时，无需等 drained() 在微批窗结束即发出", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const h = createHarness();
      const controller = new AbortController();
      h.scheduler.registerMount(1, "flood");
      h.scheduler.registerMount(2, "focus");
      h.scheduler.markInteractive(2, false);

      // 开启背压，给刷屏挂载灌入 2 × 64 KiB：首块发出后触发 4 ms 竞争节拍；推进 5 ms 越过节拍后，
      // 刷屏挂载第 2 块真正撞上 bulkHighWaterBytes，进入 blockedByWater=true 等待 drained()。
      h.setHoldAck(true);
      void h.scheduler.push(1, new Uint8Array(CHUNK).fill(0x41), controller.signal);
      void h.scheduler.push(1, new Uint8Array(CHUNK).fill(0x42), controller.signal);
      await vi.advanceTimersByTimeAsync(5);
      expect(h.outputBytes(1)).toBe(CHUNK);
      expect(h.pending).toBeGreaterThanOrEqual(BULK_HIGH_WATER);

      // 聚焦挂载收到第 1 个小包（interactivePending=true，0 ms 直发）后，同毫秒再收到第 2 个小包（进入 1 ms 微批窗）。
      expect(h.scheduler.push(2, Uint8Array.of(0x61), controller.signal)).toBeUndefined();
      expect(h.outputHex(2)).toBe("61");
      expect(h.scheduler.push(2, Uint8Array.of(0x62), controller.signal)).toBeUndefined();
      expect(h.outputHex(2)).toBe("61");

      // 不调用 drain()（刷屏仍被高水位阻塞），仅推进微批定时器 2 ms：第 2 个聚焦小包必须按时发出，不被刷屏饿死。
      await vi.advanceTimersByTimeAsync(2);
      expect(h.outputHex(2)).toBe("6162");
      // 刷屏挂载仍停留在背压水位，未被越权放行。
      expect(h.outputBytes(1)).toBe(CHUNK);
      h.scheduler.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  test("drained() 兑现到微任务执行之间若有新控制记录累加 pending，不误清零水位也不超发", async () => {
    const h = createHarness();
    const controller = new AbortController();
    h.scheduler.registerMount(1, "solo");
    h.setHoldAck(true);

    // 单挂载灌入超过 highWaterBytes（1 MiB）的字节，触发 #waitDrain()。
    const totalBlocks = 20;
    for (let i = 0; i < totalBlocks; i += 1) {
      void h.scheduler.push(1, new Uint8Array(CHUNK).fill(0x30 + i), controller.signal);
    }
    const sentBeforeDrain = h.outputBytes(1);
    expect(sentBeforeDrain).toBeGreaterThanOrEqual(HIGH_WATER);
    expect(sentBeforeDrain).toBeLessThan(totalBlocks * CHUNK);

    // 模拟传输层先排空（触发 drained() resolve），但在 .then() 微任务运行前同步又写入了超过高水位的控制记录。
    h.drain();
    h.setPending(HIGH_WATER + 16 * 1024);
    h.scheduler.notePending(h.pending);

    await flushMicrotasks();
    // 水位未被误清零：调度器不得在当前已有 >1 MiB 待写字节的情况下继续超发。
    expect(h.outputBytes(1)).toBe(sentBeforeDrain);

    // 当后续这批待写字节也真正排空后，剩余输出正常全部发完。
    h.setHoldAck(false);
    h.drain();
    await flushMicrotasks();
    expect(h.outputBytes(1)).toBe(totalBlocks * CHUNK);
    h.scheduler.dispose();
  });

  test("drain 等待期间聚焦小包插队发送后传输层排空，刷屏挂载仍能正常恢复不卡死", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const h = createHarness();
      const controller = new AbortController();
      h.scheduler.registerMount(1, "flood");
      h.scheduler.registerMount(2, "focus");
      h.scheduler.markInteractive(2, false);
      h.setHoldAck(true);

      void h.scheduler.push(1, new Uint8Array(CHUNK).fill(0x41), controller.signal);
      void h.scheduler.push(1, new Uint8Array(CHUNK).fill(0x42), controller.signal);
      // 越过 4 ms 竞争节拍，使刷屏挂载真正挂在 #waitDrain() 上。
      await vi.advanceTimersByTimeAsync(5);
      expect(h.outputBytes(1)).toBe(CHUNK);

      // drain 尚未完成时，聚焦小包插队发出并更新 pending。
      expect(h.scheduler.push(2, Uint8Array.of(0x7a), controller.signal)).toBeUndefined();
      expect(h.outputHex(2)).toBe("7a");

      // 随后传输层真正排空，刷屏剩余块应顺利恢复发出（且不卡死）。
      h.setHoldAck(false);
      h.drain();
      await flushMicrotasks();
      expect(h.outputBytes(1)).toBe(2 * CHUNK);
      h.scheduler.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  test("中继 budget 模式的 immediate 队列项豁免竞争节拍与 64 KiB 紧凑水位，同时仍遵守总 highWaterBytes", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const h = createHarness();
      const controller = new AbortController();
      h.scheduler.registerMount(1, "bg");
      h.scheduler.registerMount(2, "focus");
      // 触发聚焦交互让路窗口（16 ms）与多挂载竞争环境。
      h.scheduler.markInteractive(2, true);
      h.setHoldAck(true);

      // 非聚焦挂载连续推 3 × 64 KiB 且带 immediate: true：必须绕过 16 ms 让路、4 ms 节拍与 64 KiB 紧凑水位，同步全部发出。
      for (let i = 0; i < 3; i += 1) {
        expect(
          h.scheduler.push(1, new Uint8Array(CHUNK).fill(0x50 + i), controller.signal, {
            immediate: true,
          }),
        ).toBeUndefined();
      }
      expect(h.outputBytes(1)).toBe(3 * CHUNK);

      // 继续推带 immediate: true 的大块直至超过总 highWaterBytes（1 MiB）：仍必须遵守总高水位背压。
      for (let i = 0; i < 18; i += 1) {
        void h.scheduler.push(1, new Uint8Array(CHUNK).fill(0x60 + i), controller.signal, {
          immediate: true,
        });
      }
      const sentAtCap = h.outputBytes(1);
      expect(sentAtCap).toBeGreaterThanOrEqual(HIGH_WATER);
      expect(sentAtCap).toBeLessThan(21 * CHUNK);

      // 排空后剩余数据全部发出。
      h.setHoldAck(false);
      h.drain();
      await flushMicrotasks();
      expect(h.outputBytes(1)).toBe(21 * CHUNK);
      h.scheduler.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
