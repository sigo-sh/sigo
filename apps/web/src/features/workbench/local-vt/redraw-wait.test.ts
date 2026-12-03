import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { RedrawWait } from "./redraw-wait.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const REDRAW = new TextEncoder().encode("\x1b[2J\x1b[Hredraw");
/** core 改完尺寸紧跟着发的整屏重同步（CAN + DECSTR 开头，实测抓到的前缀），不是程序的重画。 */
const SNAPSHOT = new TextEncoder().encode("\x18\x1b[!p\x1b[?25lsnapshot");

const schedule = (ms: number, run: () => void) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

// 点击时尺寸仍不一致（兜底）：保留旧画面，等程序按新尺寸重画——PTY 到了目标尺寸之后 core 又转来输出，且停顿 32 ms。

test("PTY 到目标尺寸、随后的重画输出停下 32 ms 才算画好", async () => {
  const wait = new RedrawWait({ cols: 90, rows: 30 }, schedule);
  let done = false;
  void wait.done.then(() => (done = true));
  // PTY 还是旧尺寸时的输出不算。
  wait.output(REDRAW);
  vi.advanceTimersByTime(100);
  wait.size({ cols: 90, rows: 30 });
  vi.advanceTimersByTime(100);
  await vi.advanceTimersByTimeAsync(0);
  expect(done).toBe(false);
  wait.output(REDRAW);
  vi.advanceTimersByTime(20);
  wait.output(REDRAW);
  await vi.advanceTimersByTimeAsync(31);
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(done).toBe(true);
});

test("PTY 尺寸又被改走：重新等它回到目标尺寸；取消时立即结束", async () => {
  const wait = new RedrawWait({ cols: 90, rows: 30 }, schedule);
  let done = false;
  void wait.done.then(() => (done = true));
  wait.size({ cols: 90, rows: 30 });
  wait.output(REDRAW);
  wait.size({ cols: 80, rows: 24 });
  await vi.advanceTimersByTimeAsync(100);
  expect(done).toBe(false);
  wait.cancel();
  await vi.advanceTimersByTimeAsync(0);
  expect(done).toBe(true);
});

test("core 改尺寸后紧跟的整屏重同步不算程序重画：等程序自己的输出", async () => {
  const wait = new RedrawWait({ cols: 90, rows: 30 }, schedule);
  let done = false;
  void wait.done.then(() => (done = true));
  wait.size({ cols: 90, rows: 30 });
  wait.output(SNAPSHOT);
  await vi.advanceTimersByTimeAsync(100);
  expect(done).toBe(false);
  wait.output(REDRAW);
  await vi.advanceTimersByTimeAsync(32);
  expect(done).toBe(true);
});
