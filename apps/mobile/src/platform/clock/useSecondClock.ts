// 秒级墙钟（跨屏共用：Trade TWAP 卡 / Explore Staking 提取倒计时）：所有订阅者共用一个 1s interval，
// 末个订阅者离开即停。`active=false` 不订阅（屏失焦 / sheet 盖满时不白跑 setState）。
// 快照直接读墙钟取整到秒——同一秒内稳定（满足 useSyncExternalStore 的缓存要求），且不存状态：
// 停钟再恢复时第一帧就是当前时间，不会先画停钟那一刻的旧值再跳。interval 只负责逐秒通知。
import { useSyncExternalStore } from "react";

let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(() => {
    for (const notify of listeners) notify();
  }, 1000);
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

function getSnapshot(): number {
  const now = Date.now();
  return now - (now % 1000);
}

export function useSecondClock(active: boolean): number {
  return useSyncExternalStore(active ? subscribe : unsubscribed, getSnapshot);
}
