import type { CorePowerEventKind } from "@sigo/environment/contract";
import type { HandoffPresence } from "@sigo/terminals/contract";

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

/** 空闲状态是否算离开。 */
function awayIn(state: IdleState) {
  return state === "idle" || state === "locked";
}

/**
 * 电脑是否「已离开」（接力用）：锁屏、睡眠立即算离开，解锁算回来；定时查询的空闲状态（已含空闲阈值）
 * 为 idle / locked 算离开、恢复 active 算回来。空闲状态只在它自己变化时生效，不会盖掉锁屏 / 解锁事件的结论。
 * 唤醒时按当时的空闲状态重新核对：没设锁屏的睡眠唤醒后不会有解锁事件，空闲状态也一直是 active。
 * 起步时按当时的空闲状态报一次（启动时电脑可能已空闲或锁屏），之后只在离开状态翻转时回调。
 * 可选的 `onPower` 每次收到系统 `suspend` / `resume` 都会通知，供 Companion 暂停心跳并在唤醒后主动复核本机 core。
 */
export function trackPresence(
  onChange: (presence: HandoffPresence) => void,
  idleState: () => IdleState,
  onPower?: (event: CorePowerEventKind, at: number) => void,
): Presence {
  let idle = idleState();
  // 查不到空闲状态（unknown）时按在场起步：工作台刚打开，通常有人在用。
  let away = awayIn(idle);
  onChange({ away, at: Date.now() });
  const report = (next: boolean) => {
    if (next === away) return;
    away = next;
    onChange({ away, at: Date.now() });
  };
  const apply = (state: IdleState) => {
    if (state === "active") report(false);
    else if (awayIn(state)) report(true);
  };
  return {
    lockScreen: () => report(true),
    suspend: () => {
      onPower?.("suspend", Date.now());
      report(true);
    },
    unlockScreen: () => report(false),
    resume: () => {
      onPower?.("resume", Date.now());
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
