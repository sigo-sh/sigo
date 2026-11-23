import { createUserApi, userProfileQueryKey } from "@sigla/users/shell";

import { queryClient } from "@/boot/queryClient";

import { deviceSessions } from "../auth/paired-phone/deviceSessions";
import { apiBaseUrl } from "../shell/env";
import { createPairedUserSession } from "./pairedUserSession";

/**
 * 同一浏览器多个标签页共用一份设备会话：刷新经 Web Locks 跨标签串行（ADR-0249 §4）。不支持 Web Locks 的环境
 * （prerender / 极旧浏览器）退化为本标签内执行。
 */
function browserRefreshLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (locks === undefined) return task();
  return locks.request(`sigla.users.refresh:${key}`, task);
}

export const webUserSession = createPairedUserSession({
  devices: deviceSessions,
  api: createUserApi({}),
  origin: () => apiBaseUrl ?? window.location.origin,
  now: Date.now,
  refreshLock: browserRefreshLock,
  onSessionCleared: (identity) => {
    queryClient.removeQueries({ queryKey: userProfileQueryKey(identity), exact: true });
  },
});
