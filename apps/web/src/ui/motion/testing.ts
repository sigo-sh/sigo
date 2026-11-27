import { MotionGlobalConfig } from "motion/react";

/**
 * 单元测试里让所有 motion 动画瞬间到终态，`AnimatePresence` 离场立即卸载，断言不用等动画。
 * 只给 `ui/testing/setup.ts` 调用；没套 `MotionProvider` 的组件也生效。
 */
export function skipAnimationsInTests(): void {
  MotionGlobalConfig.skipAnimations = true;
}
