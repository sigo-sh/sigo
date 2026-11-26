import { HANDOFF_IDLE_MS } from "@sigo/terminals/contract";
import { powerMonitor } from "electron";

import type { DesktopPresence } from "./companion-messages.ts";
import { trackPresence } from "./presence.ts";

/** 多久查一次系统空闲状态。 */
const IDLE_POLL_MS = 15_000;

/**
 * 把 powerMonitor 的锁屏、睡眠、唤醒事件和定时空闲查询接到 {@link trackPresence}：
 * 空闲超过 HANDOFF_IDLE_MS 算离开。起步时报一次当前状态，之后只在离开状态翻转时回调。返回停止监听。
 */
export function watchPresence(onChange: (presence: DesktopPresence) => void): () => void {
  const idleSeconds = HANDOFF_IDLE_MS / 1000;
  const presence = trackPresence(onChange, () => powerMonitor.getSystemIdleState(idleSeconds));
  const poll = setInterval(() => presence.poll(), IDLE_POLL_MS);
  const { lockScreen, unlockScreen, suspend, resume } = presence;
  powerMonitor.on("lock-screen", lockScreen);
  powerMonitor.on("suspend", suspend);
  powerMonitor.on("resume", resume);
  powerMonitor.on("unlock-screen", unlockScreen);
  return () => {
    clearInterval(poll);
    powerMonitor.off("lock-screen", lockScreen);
    powerMonitor.off("suspend", suspend);
    powerMonitor.off("resume", resume);
    powerMonitor.off("unlock-screen", unlockScreen);
  };
}
