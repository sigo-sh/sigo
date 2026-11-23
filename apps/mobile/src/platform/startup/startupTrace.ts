// 冷启动打点（SIG-155，ADR-0331 §6）：只在设了 `EXPO_PUBLIC_STARTUP_TRACE=<采集 URL>` 的构建里记时，默认零开销。
// 时间基准是 Hermes `performance.now()`（自 JS 引擎起算）。首屏幕布收起（`revealApp`）后延迟一小段，把全部打点
// 以 JSON POST 给采集端（`tooling/mobile-performance/startup-collector.mjs`）——release 包的 console 不外送，
// 模拟器与宿主共用 localhost，POST 最省事。
const TRACE_URL = process.env.EXPO_PUBLIC_STARTUP_TRACE;
const FLUSH_DELAY_MS = 3_000;

const marks: Record<string, number> = {};
let flushScheduled = false;

/** 记一个命名打点；同名只记第一次。 */
export function markStartup(name: string): void {
  if (!TRACE_URL || name in marks) return;
  marks[name] = Math.round(performance.now() * 10) / 10;
}

/** 首屏就绪后调：延迟 `FLUSH_DELAY_MS` 让延后挂载的件也落点，再整包上报一次。 */
export function flushStartupTrace(): void {
  if (!TRACE_URL || flushScheduled) return;
  flushScheduled = true;
  setTimeout(() => {
    fetch(TRACE_URL, { method: "POST", body: JSON.stringify(marks) }).catch(() => undefined);
  }, FLUSH_DELAY_MS);
}
