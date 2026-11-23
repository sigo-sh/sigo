// 全局抽屉的帧统计探针（ADR-0286 §6 第 7 条性能闸，SIGLA-2351）——**只在 dev 包运行**。
// 口径与 spike 原型的 `[drawer-perf]` 相同：一次开 / 关（拖动 + 动画）窗口内，在 UI 线程累计帧间隔，
// 落定时打一行 `[drawer-perf] {json}` 到 Metro / 设备日志。JS 压测让 JS 线程掉到个位数 fps，证明
// 动画帧率与 JS 负载无关。
// 默认关：帧回调只在 dev 包里、经抽屉里的 dev 行切到 probe / stress 才启动（off → probe → stress → off），
// 平时零每帧开销（不干扰 animation-leak 冒烟）；生产包 `__DEV__` 为 false，开关行不渲染。
import { useEffect, useSyncExternalStore } from "react";
import { useFrameCallback, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

/** JS 压测：每 405ms 忙等 400ms ⇒ JS 线程 rAF ≈ 2fps。 */
const STRESS_BUSY_MS = 400;

/** off = 不测；probe = 测帧；stress = 测帧 + JS 压测。 */
export type DrawerPerfMode = "off" | "probe" | "stress";
const NEXT_MODE: Record<DrawerPerfMode, DrawerPerfMode> = {
  off: "probe",
  probe: "stress",
  stress: "off",
};

let mode: DrawerPerfMode = "off";
const modeListeners = new Set<() => void>();
const subscribeMode = (listener: () => void) => {
  modeListeners.add(listener);
  return () => modeListeners.delete(listener);
};
const readMode = () => mode;

export function cycleDrawerPerfMode(): void {
  mode = NEXT_MODE[mode];
  for (const listener of modeListeners) listener();
}

export function useDrawerPerfMode(): DrawerPerfMode {
  return useSyncExternalStore(subscribeMode, readMode, readMode);
}

/** 压测开着时：JS 线程忙等 + rAF 计数（报告里带上 JS fps，证明 JS 真被压住）。 */
let jsFpsNow = 0;
function useJsStressLoop(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    let frames = 0;
    let last = Date.now();
    let raf = 0;
    const tick = () => {
      frames += 1;
      const now = Date.now();
      if (now - last >= 1000) {
        jsFpsNow = Math.round((frames * 1000) / (now - last));
        frames = 0;
        last = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const busy = setInterval(() => {
      const end = Date.now() + STRESS_BUSY_MS;
      while (Date.now() < end) {
        // 忙等：占住 JS 线程
      }
    }, STRESS_BUSY_MS + 5);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(busy);
      jsFpsNow = 0;
    };
  }, [on]);
}

interface PerfRun {
  readonly frames: number;
  readonly durationMs: number;
  readonly avgFps: number;
  readonly worstFps: number;
  readonly dropped: number;
}

function report(run: PerfRun, direction: "open" | "close"): void {
  // eslint-disable-next-line no-console -- dev 取证日志，`[drawer-perf]` 口径
  console.log(
    `[drawer-perf] ${JSON.stringify({ ...run, direction, jsStress: mode === "stress", jsFps: mode === "stress" ? jsFpsNow : null })}`,
  );
}

/**
 * 返回两个 worklet：`beginRun()`（拖动起手 / 程序化开关时）与 `endRun(target)`（动画落定时）。
 * 生产包里两者都是空操作。
 */
export function useDrawerPerfProbe() {
  const tracking = useSharedValue(false);
  const frames = useSharedValue(0);
  const startTs = useSharedValue(0);
  const lastTs = useSharedValue(0);
  const maxDt = useSharedValue(0);
  const minDt = useSharedValue(1000);
  const dropped = useSharedValue(0);
  const perfMode = useDrawerPerfMode();
  useJsStressLoop(perfMode === "stress");

  const frameCallback = useFrameCallback((frame) => {
    lastTs.set(frame.timestamp);
    const dt = frame.timeSincePreviousFrame;
    if (dt === null || dt <= 0) return;
    if (dt > 4 && dt < minDt.get()) minDt.set(dt);
    if (!tracking.get()) return;
    if (frames.get() === 0) startTs.set(frame.timestamp - dt);
    frames.set(frames.get() + 1);
    if (dt > maxDt.get()) maxDt.set(dt);
    if (dt > minDt.get() * 1.5) dropped.set(dropped.get() + 1);
  }, false);
  const probing = __DEV__ && perfMode !== "off";
  useEffect(() => {
    frameCallback.setActive(probing);
    if (!probing) tracking.set(false);
  }, [frameCallback, probing, tracking]);

  function beginRun() {
    "worklet";
    if (!probing || tracking.get()) return;
    tracking.set(true);
    frames.set(0);
    maxDt.set(0);
    dropped.set(0);
  }

  function endRun(target: number) {
    "worklet";
    if (!probing || !tracking.get()) return;
    tracking.set(false);
    const count = frames.get();
    const durationMs = lastTs.get() - startTs.get();
    if (count < 2 || durationMs <= 0 || maxDt.get() <= 0) return;
    scheduleOnRN(
      report,
      {
        frames: count,
        durationMs: Math.round(durationMs),
        avgFps: Math.round((count / durationMs) * 1000),
        worstFps: Math.round(1000 / maxDt.get()),
        dropped: dropped.get(),
      },
      target === 1 ? "open" : "close",
    );
  }

  return { beginRun, endRun };
}
