/**
 * `@sigla/uikit/motion` —— 全站动画基建的唯一 seam（ADR-0022）。
 *
 * 全仓所有 motion 用法**必须**从这里取，禁直接 import `motion` / `motion/react`
 * （eslint `no-restricted-imports` 强制）。好处：版本单点锁在 uikit、reduced-motion 由
 * app 根 `MotionConfig` 统一接管、将来换库/全局关动画只改一处。
 *
 * bundle 策略：只 re-export 轻量 `m` 组件 + `LazyMotion`/`domAnimation`，**刻意不导出重量级
 * `motion`**——逼消费方用 `m`，配合 app 根一次性 `<LazyMotion features={domAnimation}>`
 * 把动画特性懒加载，避免 full bundle。需要 layout 动画时再按需引 `domMax`（届时在此扩）。
 *
 * 动效 token（ADR-0246）：`motionDuration` / `motionEasing` / `motionSpring` 由 tooling/design-system 从
 * `@sigla/design-tokens` 生成，调用点不写 `duration: 0.2` 这类字面量。写法见 coding-standards
 * `references/animation.md`。
 *
 * @see apps/web/src/boot/AppRoot.tsx 根 provider（LazyMotion + MotionConfig）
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

export { motionDuration, motionEasing, motionSpring } from "./tokens.generated";
