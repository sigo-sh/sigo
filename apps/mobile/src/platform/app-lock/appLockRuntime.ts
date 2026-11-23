// App 锁的壳 runtime（SIGLA-1494）——`appLockMachine` 的唯一驱动方：订 AppState、读写本机偏好、调原生设备认证。
// 偏好跟随设备、不跟随账户：一个键，落 `expo-sqlite/kv-store`（ADR-0125）。冷启异步读回（不开第三处同步读），
// 读回之前状态机一律遮挡，所以开着锁的用户冷启不会先闪一帧账户数据。
import { AppState } from "react-native";
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { queryOptions } from "@tanstack/react-query";
import { create } from "zustand";

import { SiglaAppLock, type AuthenticationResult } from "../../../modules/sigla-app-lock/src";
import { kvStore } from "../storage/kvStore";
import {
  appLockReducer,
  initialAppLockState,
  isShielded,
  shouldAutoPromptUnlock,
  toAppLifecycle,
  type AppLockEvent,
  type AppLockState,
} from "./appLockMachine";

export const APP_LOCK_STORAGE_KEY = "sigla.mobile.app-lock";

const useAppLockStore = create<AppLockState>(() =>
  initialAppLockState(toAppLifecycle(AppState.currentState)),
);

function dispatch(event: AppLockEvent): void {
  const previous = useAppLockStore.getState();
  const next = appLockReducer(previous, event);
  useAppLockStore.setState(next, true);
  if (shouldAutoPromptUnlock(previous, next, event)) void unlockApp();
}

let started = false;

/** 根布局模块求值期调用一次（与主题 runtime 同为 bootstrap）。 */
export function startAppLockRuntime(): void {
  if (started) return;
  started = true;
  AppState.addEventListener("change", (status) => {
    dispatch({ type: "lifecycleChanged", lifecycle: toAppLifecycle(status), now: Date.now() });
  });
  kvStore
    .getItem(APP_LOCK_STORAGE_KEY)
    .then((value) => dispatch({ type: "preferenceLoaded", enabled: value === "on" }))
    // 读不回来按「关」放行：锁是可选隐私层，不能因为存储故障把用户关在门外（金库 ACL 不依赖它）。
    .catch(() => dispatch({ type: "preferenceLoaded", enabled: false }));
}

/** 非 React 读口（测试与诊断用）。 */
export function readAppLockState(): AppLockState {
  return useAppLockStore.getState();
}

export function useAppLockEnabled(): boolean {
  return useAppLockStore((state) => state.enabled === true);
}

export function useAppLockShielded(): boolean {
  return useAppLockStore(isShielded);
}

/** 已锁：遮罩上挂解锁入口（认证面让 App 短暂 inactive 时也留着，免得入口闪没）。 */
export function useAppLockLocked(): boolean {
  return useAppLockStore((state) => state.locked);
}

/** 设备认证是否可用（设置页开关置灰判据）。默认 staleTime 0：用户可能刚去系统设置里设了密码再回来。 */
export const appLockAvailabilityQuery = queryOptions({
  queryKey: ["app-lock", "authentication-availability"],
  queryFn: () => SiglaAppLock.authenticationAvailability(),
});

function persist(enabled: boolean): void {
  // 写失败只影响下次冷启（退回关），不影响本会话。
  void kvStore.setItem(APP_LOCK_STORAGE_KEY, enabled ? "on" : "off").catch((error: unknown) => {
    console.warn("[AppLock] Failed to persist app lock preference", error);
  });
}

// 认证面同一时刻只弹一个：自动拉起与「解锁」按钮可能撞在一起。
let pendingAuthentication: Promise<AuthenticationResult> | null = null;

function authenticate(reason: string): Promise<AuthenticationResult> {
  pendingAuthentication ??= SiglaAppLock.authenticate(reason)
    .catch((): AuthenticationResult => "failed")
    .finally(() => {
      pendingAuthentication = null;
    });
  return pendingAuthentication;
}

/** 打开开关前先过一次认证：设备认证不可用时不会把用户锁死在门外。 */
export async function enableAppLock(): Promise<AuthenticationResult> {
  const result = await authenticate(i18n._(msg`Confirm it's you to turn on App lock`));
  if (result === "success") {
    dispatch({ type: "enabledChanged", enabled: true });
    persist(true);
  }
  return result;
}

export function disableAppLock(): void {
  dispatch({ type: "enabledChanged", enabled: false });
  persist(false);
}

/** 锁屏上的解锁：成功即撤遮罩；失败 / 取消保持锁定。 */
export async function unlockApp(): Promise<AuthenticationResult> {
  const result = await authenticate(i18n._(msg`Unlock Sigla`));
  if (result === "success") dispatch({ type: "unlocked" });
  return result;
}
