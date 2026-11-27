/**
 * motion 的动画特性包，只经 `provider.tsx` 的动态 `import()` 加载，独立成 chunk，不进首屏。
 *
 * 用 `domMax`（含 layout / layoutId / drag）而不是 `domAnimation`：特性登记是全局的，
 * 懒加载后体积不影响首屏，没必要再为布局动画拆第二档。
 */
export { domMax as motionFeatures } from "motion/react";
