import { useSyncExternalStore } from "react";

import type { PhoneSignPending } from "@sigla/users";

import { deviceSessions } from "./deviceSessions";
import { useDeviceSessionState, type DeviceSessionRecord } from "./deviceSessionStore";
import { phoneSignRequester } from "./pairedPhoneRuntime";

/** 正在等手机确认的那条请求（没有 ⇒ null）。 */
export function usePhoneSignPending(): PhoneSignPending | null {
  return useSyncExternalStore(
    phoneSignRequester.subscribe,
    phoneSignRequester.getSnapshot,
    phoneSignRequester.getSnapshot,
  );
}

/** 本机放弃等待（手机上那条请求到期自动作废）。 */
export const cancelPhoneSignRequest = (): void => phoneSignRequester.cancel();

/** 本机设备会话（扫码登录未启用 / 未登录 ⇒ null）。 */
export function useDeviceSessionRecord(): DeviceSessionRecord | null {
  const state = useDeviceSessionState(deviceSessions);
  return state.status === "ready" ? state.record : null;
}
