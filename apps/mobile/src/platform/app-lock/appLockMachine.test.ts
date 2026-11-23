import { describe, expect, it } from "vitest";

import {
  APP_LOCK_BACKGROUND_THRESHOLD_MS,
  appLockReducer,
  initialAppLockState,
  isShielded,
  needsUnlock,
  shouldAutoPromptUnlock,
  toAppLifecycle,
  type AppLifecycle,
  type AppLockEvent,
  type AppLockState,
} from "./appLockMachine";

const T0 = 1_000_000;

function run(events: readonly AppLockEvent[], start: AppLockState = initialAppLockState("active")) {
  return events.reduce(appLockReducer, start);
}

const loaded = (enabled: boolean): AppLockEvent => ({ type: "preferenceLoaded", enabled });
const to = (lifecycle: AppLifecycle, now: number): AppLockEvent => ({
  type: "lifecycleChanged",
  lifecycle,
  now,
});
/** iOS 进后台：active → inactive → background；回来：background → inactive → active。 */
const leave = (now: number) => [to("inactive", now), to("background", now)];
const comeBack = (now: number) => [to("inactive", now), to("active", now)];

describe("toAppLifecycle", () => {
  it("unknown / extension 不算离开前台", () => {
    expect(toAppLifecycle("unknown")).toBe("active");
    expect(toAppLifecycle("extension")).toBe("active");
    expect(toAppLifecycle("inactive")).toBe("inactive");
    expect(toAppLifecycle("background")).toBe("background");
  });
});

describe("隐私遮罩（恒开）", () => {
  it("冷启读回偏好之前一律遮挡，读回「关」即撤", () => {
    const start = initialAppLockState("active");
    expect(isShielded(start)).toBe(true);
    const state = run([loaded(false)], start);
    expect(isShielded(state)).toBe(false);
    expect(needsUnlock(state)).toBe(false);
  });

  it("App 锁关：inactive / background 不盖 JS 遮罩（只靠原生模糊），回前台不锁", () => {
    const base = run([loaded(false)]);
    expect(isShielded(appLockReducer(base, to("inactive", T0)))).toBe(false);
    const away = run(leave(T0), base);
    expect(isShielded(away)).toBe(false);
    const back = run(comeBack(T0 + 10 * APP_LOCK_BACKGROUND_THRESHOLD_MS), away);
    expect(isShielded(back)).toBe(false);
    expect(back.locked).toBe(false);
  });

  it("App 锁开：离开前台即盖（锁待定），未满阈值回来即撤", () => {
    const base = run([loaded(true), { type: "unlocked" }]);
    expect(isShielded(appLockReducer(base, to("inactive", T0)))).toBe(true);
    const away = run(leave(T0), base);
    expect(isShielded(away)).toBe(true);
    const back = run(comeBack(T0 + APP_LOCK_BACKGROUND_THRESHOLD_MS - 1), away);
    expect(isShielded(back)).toBe(false);
  });
});

describe("App 锁（可选）", () => {
  it("开启后冷启动即锁，解锁后撤遮罩", () => {
    const state = run([loaded(true)]);
    expect(needsUnlock(state)).toBe(true);
    const unlocked = appLockReducer(state, { type: "unlocked" });
    expect(isShielded(unlocked)).toBe(false);
  });

  it("后台未满阈值回来：不锁", () => {
    const state = run([
      loaded(true),
      { type: "unlocked" },
      ...leave(T0),
      ...comeBack(T0 + APP_LOCK_BACKGROUND_THRESHOLD_MS - 1),
    ]);
    expect(state.locked).toBe(false);
    expect(isShielded(state)).toBe(false);
  });

  it("后台满阈值回来：锁，遮罩保持并要求解锁", () => {
    const state = run([
      loaded(true),
      { type: "unlocked" },
      ...leave(T0),
      ...comeBack(T0 + APP_LOCK_BACKGROUND_THRESHOLD_MS),
    ]);
    expect(state.locked).toBe(true);
    expect(isShielded(state)).toBe(true);
    expect(needsUnlock(state)).toBe(true);
  });

  it("只有 inactive（Face ID 面 / 通知中心）再久也不锁", () => {
    const state = run([
      loaded(true),
      { type: "unlocked" },
      to("inactive", T0),
      to("active", T0 + 10 * APP_LOCK_BACKGROUND_THRESHOLD_MS),
    ]);
    expect(state.locked).toBe(false);
  });

  it("认证失败 / 取消：保持锁定；认证面让 App 短暂 inactive 也不改变", () => {
    const locked = run([loaded(true)]);
    const afterCancel = run([to("inactive", T0), to("active", T0 + 1)], locked);
    expect(needsUnlock(afterCancel)).toBe(true);
  });

  it("后台期间计时起点不被重复的 background 事件刷新", () => {
    const state = run([
      loaded(true),
      { type: "unlocked" },
      ...leave(T0),
      to("background", T0 + APP_LOCK_BACKGROUND_THRESHOLD_MS / 2),
      ...comeBack(T0 + APP_LOCK_BACKGROUND_THRESHOLD_MS),
    ]);
    expect(state.locked).toBe(true);
  });

  it("关闭开关：立即解除锁定，之后再久也不锁", () => {
    const disabled = run([loaded(true), { type: "enabledChanged", enabled: false }]);
    expect(disabled.locked).toBe(false);
    const state = run(
      [...leave(T0), ...comeBack(T0 + 10 * APP_LOCK_BACKGROUND_THRESHOLD_MS)],
      disabled,
    );
    expect(state.locked).toBe(false);
    expect(isShielded(state)).toBe(false);
  });

  it("运行中打开开关不会当场锁；下次离开满阈值才锁", () => {
    const enabled = run([loaded(false), { type: "enabledChanged", enabled: true }]);
    expect(enabled.locked).toBe(false);
    const state = run([...leave(T0), ...comeBack(T0 + APP_LOCK_BACKGROUND_THRESHOLD_MS)], enabled);
    expect(state.locked).toBe(true);
  });

  it("偏好读回前用户已改开关：以用户的为准", () => {
    const state = run([{ type: "enabledChanged", enabled: false }, loaded(true)]);
    expect(state.enabled).toBe(false);
    expect(state.locked).toBe(false);
  });
});

describe("自动拉起认证面", () => {
  /** 逐步跑事件，记下哪几步之后会自动拉起认证。 */
  function promptsAlong(events: readonly AppLockEvent[]) {
    let state = initialAppLockState("active");
    const prompted: number[] = [];
    events.forEach((event, index) => {
      const next = appLockReducer(state, event);
      if (shouldAutoPromptUnlock(state, next, event)) prompted.push(index);
      state = next;
    });
    return prompted;
  }

  it("冷启读回「开」即拉起一次", () => {
    expect(promptsAlong([loaded(true)])).toEqual([0]);
  });

  it("取消认证（认证面让 App inactive 再回 active）不会再弹", () => {
    expect(promptsAlong([loaded(true), to("inactive", T0), to("active", T0 + 1)])).toEqual([0]);
  });

  it("从后台回来落锁时拉起；未满阈值回来不拉起", () => {
    const events = [
      loaded(true),
      { type: "unlocked" } as const,
      ...leave(T0),
      ...comeBack(T0 + 1),
      ...leave(T0 + 2),
      ...comeBack(T0 + 2 + APP_LOCK_BACKGROUND_THRESHOLD_MS),
    ];
    expect(promptsAlong(events)).toEqual([0, events.length - 1]);
  });

  it("锁着进后台再回来：再拉起一次", () => {
    const events = [loaded(true), ...leave(T0), ...comeBack(T0 + 1)];
    expect(promptsAlong(events)).toEqual([0, events.length - 1]);
  });

  it("开关关着：永不拉起", () => {
    expect(
      promptsAlong([
        loaded(false),
        ...leave(T0),
        ...comeBack(T0 + APP_LOCK_BACKGROUND_THRESHOLD_MS),
      ]),
    ).toEqual([]);
  });
});
