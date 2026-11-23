/**
 * `sonner-native` 的测试替身（SIGLA-623）——由 `vitest.config.ts` 的 alias 无条件装上，同
 * `expo-haptics` / `expo-image` 那批替身。
 *
 * 为什么必须替换而不是用真身：sonner-native 的入口顶层就 import `react-native-reanimated` 与
 * `react-native-screens`（Toaster 默认包 `FullWindowOverlay`）——reanimated 在 jsdom 下 import 即炸
 * （见同目录 `reanimatedMock.ts` 的说明），screens 的 FullWindowOverlay 也没有 jsdom 面。
 *
 * 替的是**库那一层**，不是门面：`platform/feedback` 的 defer-until-idle、时长分档、severity 映射在
 * 测试里跑的仍是真代码。要数 `toast.custom(...)` 调用次数的测试各自 `vi.mock("sonner-native", …)`
 * 用 `vi.importActual` 拿回本替身再覆盖（同 `haptics.test.ts` 对 `expo-haptics` 的写法）。
 */
import type { ReactElement } from "react";

/** `<Toaster/>` 挂载点在测试里渲染成空——toast 的内容断言走 `toast.custom` 的调用形状，不渲染真浮层。 */
export function Toaster(_props: Record<string, unknown>): null {
  return null;
}

function noop(): void {}

type CustomData = { readonly duration?: number };

export const toast = {
  custom: (_jsx: ReactElement, _data?: CustomData): string => "",
  success: noop,
  info: noop,
  error: noop,
  warning: noop,
  loading: noop,
  dismiss: noop,
  wiggle: noop,
  promise: () => "",
};
