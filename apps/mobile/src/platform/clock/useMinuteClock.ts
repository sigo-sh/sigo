// 分钟级墙钟（同 `useSecondClock` 的形态，步长 60s）：浏览页的「即将到期」成员 / 倒计时 / 排序只需要
// 分钟粒度，用秒级时钟会把整屏投影每秒重算一遍。所有订阅者共用一个 interval，末个订阅者离开即停；
// `active=false` 不订阅（屏失焦 / sheet 盖满时不白跑）。
import { useSyncExternalStore } from "react";

const MINUTE_MS = 60_000;

let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(() => {
    for (const notify of listeners) notify();
  }, MINUTE_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

function unsubscribed(): () => void {
  return () => undefined;
}

/** 快照取当前墙钟按分钟取整：同一分钟内恒定，停钟再恢复时第一帧就是当前时间。 */
function getSnapshot(): number {
  const now = Date.now();
  return now - (now % MINUTE_MS);
}

export function useMinuteClock(active: boolean): number {
  return useSyncExternalStore(active ? subscribe : unsubscribed, getSnapshot);
}
