import { logRelayMetric } from "./environment/relay-traffic.ts";

// 终端首屏与输入读数（SIGO-294 前后对比）：只在开发构建里打日志。首屏判定同 Web 中继路径（SIGO-293）：
// 第一段输出之后静默 32 ms，或第一段输出后满 1 s。

const QUIET_MS = 32;
const MAX_SETTLE_MS = 1000;
const IDLE_READING_MS = 10_000;

/** 读数用的时钟（发送起点等）。 */
export function meterClock(): number {
  return performance.now();
}

export interface TerminalMeter {
  /** 一段终端输出已写进原生视图。 */
  output(): void;
  /** 一次发送（草稿或按键）完成。 */
  sent(startedAt: number): void;
  stop(): void;
}

export function meterTerminal(path: string): TerminalMeter {
  const noop = { output() {}, sent() {}, stop() {} };
  if (!__DEV__) return noop;
  const started = performance.now();
  let first: number | undefined;
  let settled = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let quiet: ReturnType<typeof setTimeout> | undefined;
  function later(ms: number, run: () => void) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, ms);
    timers.add(timer);
    return timer;
  }
  function settle() {
    if (settled || first === undefined) return;
    settled = true;
    logRelayMetric("first-screen", path, { ms: Math.round(performance.now() - started) });
  }
  return {
    output() {
      const now = performance.now();
      if (first === undefined) {
        first = now;
        logRelayMetric("first-output", path, { ms: Math.round(now - started) });
        later(MAX_SETTLE_MS, settle);
        later(IDLE_READING_MS, () =>
          logRelayMetric("idle-10s", path, { ms: Math.round(performance.now() - started) }),
        );
      }
      if (settled) return;
      if (quiet) {
        clearTimeout(quiet);
        timers.delete(quiet);
      }
      quiet = later(QUIET_MS, settle);
    },
    sent(startedAt) {
      logRelayMetric("sent", path, { ms: Math.round(performance.now() - startedAt) });
    },
    stop() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },
  };
}
