import type { DesktopPresence } from "./companion-messages.ts";

/** 系统空闲状态（与 Electron `powerMonitor.getSystemIdleState` 同值）。 */
export type IdleState = "active" | "idle" | "locked" | "unknown";

/** 系统事件与定时查询的入口，由 Electron 宿主接到 powerMonitor 上。 */
export interface Presence {
  lockScreen: () => void;
  unlockScreen: () => void;
  suspend: () => void;
  resume: () => void;
  /** 定时查一次空闲状态。 */
  poll: () => void;
}

/**
 * 电脑是否「已离开」（接力用）：锁屏、睡眠立即算离开，解锁算回来；定时查询的空闲状态（已含空闲阈值）
 * 为 idle / locked 算离开、恢复 active 算回来。空闲状态只在它自己变化时生效，不会盖掉锁屏 / 解锁事件的结论。
 * 唤醒时按当时的空闲状态重新核对：没设锁屏的睡眠唤醒后不会有解锁事件，空闲状态也一直是 active。
 * 只在离开状态翻转时回调。
 */
export function trackPresence(
  onChange: (presence: DesktopPresence) => void,
  idleState: () => IdleState,
): Presence {
  let away = false;
  const report = (next: boolean) => {
    if (next === away) return;
    away = next;
    onChange({ away, at: Date.now() });
  };
  const apply = (state: IdleState) => {
    if (state === "active") report(false);
    else if (state === "idle" || state === "locked") report(true);
  };
  let idle = idleState();
  return {
    lockScreen: () => report(true),
    suspend: () => report(true),
    unlockScreen: () => report(false),
    resume: () => {
      idle = idleState();
      apply(idle);
    },
    poll: () => {
      const state = idleState();
      if (state === idle) return;
      idle = state;
      apply(state);
    },
  };
}
