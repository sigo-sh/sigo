import { LazyMotion, MotionConfig } from "motion/react";
import type { ReactNode } from "react";

import { defaultTransition } from "./presets.ts";

const loadFeatures = () => import("./features.ts").then(({ motionFeatures }) => motionFeatures);

/**
 * 全站动画根，挂在 app 根上一次（ADR-0010）。
 *
 * - `LazyMotion strict`：特性包异步加载；误用整包 `motion.*` 组件时直接报错，只能用 `m.*`。
 * - `reducedMotion="user"`：跟随系统「减少动态效果」，位移与缩放跳过，透明度与颜色保留。
 *   桌面 Electron 读的就是 macOS 的这个设置。
 * - `transition`：调用点不写过渡时的默认档位（`base` + `standard`）。
 * - `skipAnimations`：测试里所有动画瞬间到终态，`AnimatePresence` 离场立即卸载。
 */
export function MotionProvider({
  children,
  skipAnimations = false,
}: {
  children: ReactNode;
  skipAnimations?: boolean;
}) {
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig
        reducedMotion="user"
        transition={defaultTransition}
        skipAnimations={skipAnimations}
      >
        {children}
      </MotionConfig>
    </LazyMotion>
  );
}
