/**
 * 全站动画基建的唯一 seam。
 *
 * 所有 motion 用法**必须**从这里取，禁止直接 import `motion` / `motion/react`：
 * 版本单点锁在这里，reduced-motion 由 app 根 `MotionConfig` 统一接管，将来换库或
 * 全局关动画只改一处。
 *
 * bundle 策略：只 re-export 轻量 `m` 组件 + `LazyMotion`/`domAnimation`，**刻意不导出
 * 重量级 `motion`**——逼消费方用 `m`，配合 app 根一次性 `<LazyMotion features={domAnimation}>`
 * 把动画特性懒加载。需要 layout 动画时再按需引 `domMax`。
 *
 * 动效 token 从 `@herdbeat/design-tokens` 推导，调用点不写 `duration: 0.2` 这类字面量。
 */
export {
  m,
  AnimatePresence,
  LazyMotion,
  domAnimation,
  MotionConfig,
  useReducedMotion,
} from "motion/react";

export type { Variants, Transition, MotionProps, TargetAndTransition } from "motion/react";

export { motionDuration, motionEasing, motionSpring } from "./tokens.ts";
