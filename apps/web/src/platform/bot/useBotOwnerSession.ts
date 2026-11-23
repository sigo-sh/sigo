// Bot 取所有者会话的同一口（SIGLA-1815）：把 users 控制器的 canonical 快照投影成**非 secret 元数据**，
// token 不进 React，请求时经 `webBotRuntime.readOwnerCredential` 现读。
// web 只有扫码配对一条登录路径（ADR-0207），会话不存在 = 未登录，没有「观察账户」态。
import { useSyncExternalStore } from "react";

import type { BotOwnerSession } from "@sigla/bot";
import { useUserSession, type UserSessionSnapshot } from "@sigla/users";
import { userFlowScopeOf } from "@sigla/users/shell";

import { deviceSessions } from "../auth/paired-phone/deviceSessions";
import type { DeviceSessionState } from "../auth/paired-phone/deviceSessionStore";

/** 会话已建立时的元数据；恢复中 / 未登录 / 不可用一律 null。 */
export function botOwnerSessionOf(snapshot: UserSessionSnapshot): BotOwnerSession | null {
  if (
    snapshot.status !== "ready" ||
    !snapshot.sessionPresent ||
    snapshot.apiOrigin === null ||
    snapshot.walletAddress === null ||
    snapshot.userId === null
  )
    return null;
  return {
    ...userFlowScopeOf(snapshot),
    status: "ready",
    apiOrigin: snapshot.apiOrigin,
    walletAddress: snapshot.walletAddress,
    userId: snapshot.userId,
    sessionPresent: true,
  };
}

export interface BotOwnerSessionState {
  /** undefined = 还在恢复本机会话；null = 没有有效会话（未登录 / 已失效）。 */
  readonly session: BotOwnerSession | null | undefined;
}

/**
 * 会话投影（纯函数，便于回归）：users 控制器没绑钱包时恒为 `idle`、不会转 `signed-out`，
 * 所以 web 的「是否登录」以设备会话存储为准——存储还在加载 / 已有设备会话但控制器尚未绑定 ⇒ 恢复中；
 * 存储已就绪且无记录 ⇒ 未登录（访客）。把 `idle` 一律当恢复中会让访客页无限转圈。
 */
export function resolveBotOwnerSession(
  snapshot: UserSessionSnapshot,
  device: DeviceSessionState,
): BotOwnerSession | null | undefined {
  if (snapshot.status === "restoring") return undefined;
  if (snapshot.status === "idle") {
    if (device.status === "loading" || device.record !== null) return undefined;
    return null;
  }
  return botOwnerSessionOf(snapshot);
}

export function useBotOwnerSession(): BotOwnerSessionState {
  const snapshot = useUserSession();
  const device = useSyncExternalStore(deviceSessions.subscribe, deviceSessions.getState);
  return { session: resolveBotOwnerSession(snapshot, device) };
}
