// App 锁 + 隐私遮罩的状态机（SIGLA-1494）——纯函数，壳 runtime（`appLockRuntime.ts`）是唯一驱动方。
//
// 两层，互不替代（contexts/wallet CONTEXT「App 锁」）：
// - **隐私遮罩**（恒开）：App 不在前台就盖。切换器快照靠原生同步盖（`modules/sigla-app-lock`，iOS 为深色模糊）；这里的 JS
//   不透明品牌遮罩只在 App 锁开着时给「锁待定」兜底——进后台时还不知道回来时会不会超阈值，先盖着，回来不需要锁就撤
//   （否则原生遮罩在 `didBecomeActive` 先撤、JS 落锁晚一拍，中间会闪出账户数据）。锁关着时它不出场，免得把原生模糊盖成一片 Logo。
// - **App 锁**（可选，默认关）：后台停留 ≥ 阈值再回前台、或冷启动，须设备认证才撤遮罩。只认真进后台：iOS 的
//   `inactive`（Face ID 面 / 通知中心 / 来电横幅）是短暂打断，不计时。
// 锁的状态只住在本模块，不进 wallet / account；金库 ACL 不依赖它，它也不替代金库 ACL。

/** 后台停留多久再回来要重新认证。1 分钟：切出去复制地址 / 看一眼行情再回来不打扰，放下手机走开则必锁。 */
export const APP_LOCK_BACKGROUND_THRESHOLD_MS = 60_000;

export type AppLifecycle = "active" | "inactive" | "background";

export interface AppLockState {
  /** 用户开关；`null` = 本机持久化偏好尚未读回（冷启瞬间，此时一律遮挡）。 */
  readonly enabled: boolean | null;
  readonly lifecycle: AppLifecycle;
  readonly locked: boolean;
  /** 本次进后台的时刻；不在后台时为 `null`。 */
  readonly backgroundedAt: number | null;
}

export type AppLockEvent =
  | { readonly type: "preferenceLoaded"; readonly enabled: boolean }
  | { readonly type: "lifecycleChanged"; readonly lifecycle: AppLifecycle; readonly now: number }
  | { readonly type: "enabledChanged"; readonly enabled: boolean }
  | { readonly type: "unlocked" };

/**
 * RN `AppStateStatus` → 生命周期。`unknown`（iOS 冷启早期）/ `extension` 不算离开前台。
 * RN 0.87 起 `AppState.currentState` 声明为 `string | null | undefined`，未定同样不算离开前台。
 */
export function toAppLifecycle(status: string | null | undefined): AppLifecycle {
  return status === "background" || status === "inactive" ? status : "active";
}

export function initialAppLockState(lifecycle: AppLifecycle): AppLockState {
  return { enabled: null, lifecycle, locked: false, backgroundedAt: null };
}

export function appLockReducer(state: AppLockState, event: AppLockEvent): AppLockState {
  switch (event.type) {
    case "preferenceLoaded":
      // 读回之前用户已在本会话改过开关（理论上不可能：遮罩期间设置页不可达）⇒ 以用户的为准。
      if (state.enabled !== null) return state;
      // 冷启动即锁。
      return { ...state, enabled: event.enabled, locked: event.enabled };
    case "lifecycleChanged": {
      if (event.lifecycle === "background") {
        return {
          ...state,
          lifecycle: "background",
          backgroundedAt: state.backgroundedAt ?? event.now,
        };
      }
      if (event.lifecycle === "inactive") {
        // iOS 回前台的路径是 background → inactive → active：计时起点要留到 active 才结算。
        return { ...state, lifecycle: "inactive" };
      }
      const awayLongEnough =
        state.backgroundedAt !== null &&
        event.now - state.backgroundedAt >= APP_LOCK_BACKGROUND_THRESHOLD_MS;
      return {
        ...state,
        lifecycle: "active",
        backgroundedAt: null,
        locked: state.locked || (state.enabled === true && awayLongEnough),
      };
    }
    case "enabledChanged":
      return { ...state, enabled: event.enabled, locked: event.enabled && state.locked };
    case "unlocked":
      return { ...state, locked: false };
  }
}

/** 盖 JS 不透明遮罩：偏好未读回、已锁、或锁开着且不在前台（锁待定）。锁关着离开前台只靠原生遮罩。 */
export function isShielded(state: AppLockState): boolean {
  return (
    state.enabled === null ||
    state.locked ||
    (state.enabled === true && state.lifecycle !== "active")
  );
}

/** 已锁且在前台：遮罩上的解锁入口可用。 */
export function needsUnlock(state: AppLockState): boolean {
  return state.locked && state.lifecycle === "active";
}

/**
 * 这一步之后要不要自动拉起认证面：冷启读回「开」、或从后台回来落锁。
 * 认证面本身会让 App 短暂 `inactive`，取消后回到 `active` 不算「从后台回来」——否则取消一次弹一次、永远关不掉。
 */
export function shouldAutoPromptUnlock(
  previous: AppLockState,
  next: AppLockState,
  event: AppLockEvent,
): boolean {
  if (!needsUnlock(next)) return false;
  if (event.type === "preferenceLoaded") return true;
  return event.type === "lifecycleChanged" && previous.backgroundedAt !== null;
}
