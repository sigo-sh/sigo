/**
 * 全站动画基建的唯一入口（ADR-0010）。
 *
 * 壳和组件库一律从这里取，禁止直接 import `motion` / `motion/*` / `framer-motion`
 * （`sigo/motion` 规则拦截）：版本单点锁在这里，减少动态效果、默认过渡和测试跳过动画
 * 由 app 根的 `MotionProvider` 统一接管。
 *
 * - 组件用 `m.*`（`motion/react-m` 的命名空间，含兼容 LazyMotion 的 `m.Reorder`）；
 *   刻意不导出整包 `motion`，`LazyMotion strict` 下误用会直接报错。
 * - 过渡与进出场用 `transitions` / `presence` 预设，时长缓动弹簧只来自 `@sigo/design-tokens`。
 * - 本文件不在 `ui/index.ts` 主入口里导出，免得没用动画的页面把它拉进首屏。
 */
export * as m from "motion/react-m";

export {
  AnimatePresence,
  LayoutGroup,
  useAnimate,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";

export type { MotionProps, TargetAndTransition, Transition, Variants } from "motion/react";

export { MotionProvider } from "./provider.tsx";
export { defaultTransition, presence, transitions } from "./presets.ts";
export { motionDuration, motionEasing, motionSpring } from "./tokens.ts";
