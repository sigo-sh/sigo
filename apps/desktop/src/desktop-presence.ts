import { HANDOFF_IDLE_MS } from "@sigo/terminals/contract";
import { powerMonitor } from "electron";

import type { DesktopPresence } from "./companion-messages.ts";

/** 多久查一次系统空闲状态。 */
const IDLE_POLL_MS = 15_000;

/**
 * 电脑是否「已离开」（接力用）：锁屏、睡眠立即算离开，解锁算回来；另外每 IDLE_POLL_MS 查一次系统空闲状态，
 * 空闲超过 HANDOFF_IDLE_MS（或已锁屏）算离开、恢复活动算回来。空闲状态只在它自己变化时生效，
 * 不会盖掉锁屏 / 解锁事件的结论。只在离开状态翻转时回调。返回停止监听。
 */
export function watchPresence(onChange: (presence: DesktopPresence) => void): () => void {
  let away = false;
  const report = (next: boolean) => {
    if (next === away) return;
    away = next;
    onChange({ away, at: Date.now() });
  };
  const leave = () => report(true);
  const back = () => report(false);
  const idleSeconds = HANDOFF_IDLE_MS / 1000;
  let idle = powerMonitor.getSystemIdleState(idleSeconds);
  const poll = setInterval(() => {
    const state = powerMonitor.getSystemIdleState(idleSeconds);
    if (state === idle) return;
    idle = state;
    if (state === "active") back();
    else if (state === "idle" || state === "locked") leave();
  }, IDLE_POLL_MS);
  powerMonitor.on("lock-screen", leave);
  powerMonitor.on("suspend", leave);
  powerMonitor.on("unlock-screen", back);
  return () => {
    clearInterval(poll);
    powerMonitor.off("lock-screen", leave);
    powerMonitor.off("suspend", leave);
    powerMonitor.off("unlock-screen", back);
  };
}
