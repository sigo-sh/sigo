/**
 * 全局秒级 tick
 *
 * 多个 cell 需要每秒更新时，用本 hook 共享同一个 setInterval。
 * 比每个 cell 自己挂 setInterval 节省 N-1 个 timer 与 N-1 次 setState 闭包开销。
 */
import { useEffect, useState } from "react";

type Listener = (tick: number) => void;

const listeners = new Set<Listener>();
let intervalId: ReturnType<typeof setInterval> | null = null;

function ensureStarted(): void {
  if (intervalId != null || typeof window === "undefined") return;
  intervalId = setInterval(() => {
    const now = Date.now();
    for (const l of listeners) l(now);
  }, 1000);
}

function maybeStop(): void {
  if (listeners.size === 0 && intervalId != null) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

export function useSecondTick(): number {
  const [tick, setTick] = useState(() => Date.now());

  useEffect(() => {
    listeners.add(setTick);
    ensureStarted();
    return () => {
      listeners.delete(setTick);
      maybeStop();
    };
  }, []);

  return tick;
}
