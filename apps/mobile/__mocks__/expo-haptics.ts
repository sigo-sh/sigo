/**
 * `expo-haptics` 的测试替身（SIGLA-641）——由 `vitest.config.ts` 的 alias **无条件**装上，
 * 不靠 vitest 的 `__mocks__` 自动发现（那要每个测试各写一句 `vi.mock`）。
 *
 * 为什么必须替换而不是直接用真身：expo-haptics 的 `main` 指向**未编译**的 `src/Haptics.ts`，
 * 顶层就 import `expo-modules-core`，而后者在模块作用域读 `__DEV__` 和 `globalThis.expo.EventEmitter`
 * ——两样都只有 metro bundle + 原生 runtime 才有。任何 import 链够到触觉门面的测试（trade 那几个
 * 集成测试都够得到）会在 import 期直接炸，与被测逻辑无关。
 *
 * 替的是**原生调用那一层**，不是门面：`platform/haptics/haptics.ts` 的平台分流、偏好闸门、
 * fire-and-forget 在测试里跑的仍是真代码。常量值照抄上游 `Haptics.types.ts`（公开 API，稳定）；
 * 名字写错会先被 tsc 拦住——类型检查用的是真包，alias 只在 vitest 生效。
 */
export const NotificationFeedbackType = {
  Success: "success",
  Warning: "warning",
  Error: "error",
} as const;

export const ImpactFeedbackStyle = {
  Light: "light",
  Medium: "medium",
  Heavy: "heavy",
  Soft: "soft",
  Rigid: "rigid",
} as const;

export const AndroidHaptics = {
  Confirm: "confirm",
  Reject: "reject",
  Gesture_Start: "gesture-start",
  Gesture_End: "gesture-end",
  Toggle_On: "toggle-on",
  Toggle_Off: "toggle-off",
  Clock_Tick: "clock-tick",
  Context_Click: "context-click",
  Drag_Start: "drag-start",
  Keyboard_Tap: "keyboard-tap",
  Keyboard_Press: "keyboard-press",
  Keyboard_Release: "keyboard-release",
  Long_Press: "long-press",
  Virtual_Key: "virtual-key",
  Virtual_Key_Release: "virtual-key-release",
  No_Haptics: "no-haptics",
  Segment_Tick: "segment-tick",
  Segment_Frequent_Tick: "segment-frequent-tick",
  Text_Handle_Move: "text-handle-move",
} as const;

export function notificationAsync(): Promise<void> {
  return Promise.resolve();
}

export function impactAsync(): Promise<void> {
  return Promise.resolve();
}

export function selectionAsync(): Promise<void> {
  return Promise.resolve();
}

export function performAndroidHapticsAsync(): Promise<void> {
  return Promise.resolve();
}
