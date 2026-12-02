import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { FirstScreen } from "./first-screen.ts";

// 第一屏收齐的判断（SIGO-293）：重放一口气到达后停顿 32 ms 即算收齐；一直刷屏最多等 1 s；只报一次。

let ready = 0;
let screen: FirstScreen;

beforeEach(() => {
  vi.useFakeTimers();
  ready = 0;
  screen = new FirstScreen({
    schedule(ms, run) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    ready: () => void ready++,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

test("还没有尺寸或输出时不报告", () => {
  vi.advanceTimersByTime(5000);
  expect(ready).toBe(0);
});

test("重放连续到达时等它停下 32 ms 才算收齐", () => {
  screen.activity();
  vi.advanceTimersByTime(20);
  screen.activity();
  vi.advanceTimersByTime(31);
  expect(ready).toBe(0);
  vi.advanceTimersByTime(1);
  expect(ready).toBe(1);
  expect(screen.done).toBe(true);
  // 之后的输出是新的 PTY 输出，不再报告。
  screen.activity();
  vi.advanceTimersByTime(100);
  expect(ready).toBe(1);
});

test("一直刷屏时最多等 1 s", () => {
  for (let elapsed = 0; elapsed < 999; elapsed += 10) {
    screen.activity();
    vi.advanceTimersByTime(10);
  }
  expect(ready).toBe(1);
  vi.advanceTimersByTime(2000);
  expect(ready).toBe(1);
});

test("挂载结束后不再报告", () => {
  screen.activity();
  screen.dispose();
  vi.advanceTimersByTime(2000);
  expect(ready).toBe(0);
});
