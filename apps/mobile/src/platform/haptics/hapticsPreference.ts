// 触觉开关的持久化偏好（SIGLA-641 / SIGLA-618 裁决②前置条件 2）——门面 `haptics.ts` 的唯一闸门。
//
// 形态抄 `platform/i18n/localeStore`：zustand + `persist` + `expo-sqlite/kv-store`（ADR-0125）。
//
// **默认开**；`persist` 的回读是异步的，冷启到 rehydrate 完成之间的那几十毫秒读到的是默认值 true。
// 这段窗口内不可能有用户动作（导航树尚未可交互），故不像 theme 那样给 bootstrap 加 hydration 门。
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { kvStore } from "../storage/kvStore";

const STORAGE_KEY = "sigla.mobile.haptics";

interface MobileHapticsState {
  readonly enabled: boolean;
}

export const useMobileHapticsStore = create<MobileHapticsState>()(
  persist((): MobileHapticsState => ({ enabled: true }), {
    name: STORAGE_KEY,
    storage: createJSONStorage(() => kvStore),
  }),
);

/**
 * 非 React 读口——门面的调用点大半不在组件里（手势 worklet 的 `runOnJS` 回调、提交结果的
 * async 回调），拿不到 hook。
 */
export function isHapticsEnabled(): boolean {
  return useMobileHapticsStore.getState().enabled;
}

export function useHapticsEnabled(): boolean {
  return useMobileHapticsStore((state) => state.enabled);
}

export function setHapticsEnabled(enabled: boolean): void {
  useMobileHapticsStore.setState({ enabled });
}
