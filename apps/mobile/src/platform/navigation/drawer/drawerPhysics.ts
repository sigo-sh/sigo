// 全局抽屉的跟手与松手判定（ADR-0286 §5 / §6 第 4 条，SIGLA-2351）。
// 手势（RNGH Pan，UI 线程）、程序化开关与后续的原生左边缘识别器共用这一份：都是 worklet 纯函数。
//
// 🔴 worklet 两条硬约束（apps/mobile/docs/animation/README.md「worklet 硬约束」，SIGLA-678）：
//   ① worklet 不提升——引用别的 worklet 的函数必须写在被引用者之后；
//   ② 参数默认值不准读模块常量（参数作用域早于闭包解构，UI 线程上读不到）。
// vitest 不跑 worklets babel 插件，两条对单测隐形，`drawerPhysics.test.ts` 末尾的源码形态守卫盯着。

/** 主屏右侧露出的宽度（pt）：抽屉宽 = 屏宽 − 它。 */
export const DRAWER_EXPOSED = 72;
/** 松手速度阈值（pt/s）：超过按速度方向定开合，否则看位置是否过半。 */
export const DRAWER_VELOCITY_THRESHOLD = 500;
/** 拉过全开位置后的位移衰减系数。 */
export const DRAWER_RUBBER = 0.2;
/** 拉过全开后的进度上限（108%）。 */
export const DRAWER_RUBBER_MAX = 1.08;
/**
 * 遮罩满开透明度。遮罩色 = 主题 `background`（ADR-0286 §5 2026-11-19 修订，同 X / ChatGPT）：
 * light 是一层白雾把页面卡冲淡，dark 是压暗。真机调手感只改这一个数。
 */
export const DRAWER_SCRIM_OPACITY = 0.5;
/** 页面卡左缘阴影（iOS）：满开不透明度与模糊半径，随开合进度淡入。dark 下基本不可见，已接受。 */
export const DRAWER_SHADOW_OPACITY = 0.12;
export const DRAWER_SHADOW_RADIUS = 24;

/**
 * 开合 spring：临界阻尼 `damping = 2√(stiffness·mass)` + `overshootClamping`，0 过冲（animation.md「不要可见的过冲」）。
 * stiffness 以真机手感为准（ADR-0286 Status 待大佬亲手判），改这一个数即可；damping 随它算，别单独改。
 * mobile 的 motion token 没有弹簧档（`motion.generated.ts` 只有时长与缓动），故常量留在这里。
 */
const DRAWER_STIFFNESS = 400;
const DRAWER_MASS = 1;
export const DRAWER_SPRING = {
  stiffness: DRAWER_STIFFNESS,
  mass: DRAWER_MASS,
  damping: 2 * Math.sqrt(DRAWER_STIFFNESS * DRAWER_MASS),
  overshootClamping: true,
} as const;

/** 起手（含动画中途被手指接住）：从当前位置接手；橡皮筋段按 1 起算，免得松手前那段衰减被二次放大。 */
export function grabProgress(current: number): number {
  "worklet";
  return Math.min(current, 1);
}

/** 拖动中的进度：`raw = start + dx / drawerWidth`；超过 1 按 0.2 衰减、封顶 1.08；不低于 0。 */
export function dragProgress(start: number, translationX: number, drawerWidth: number): number {
  "worklet";
  const raw = start + translationX / drawerWidth;
  if (raw > 1) return Math.min(1 + (raw - 1) * DRAWER_RUBBER, DRAWER_RUBBER_MAX);
  return Math.max(raw, 0);
}

/** 松手目标：|vx| > 500pt/s 按速度方向，否则过半开、不过半关。返回 1 = 开、0 = 关。 */
export function releaseTarget(progress: number, velocityX: number): 0 | 1 {
  "worklet";
  if (Math.abs(velocityX) > DRAWER_VELOCITY_THRESHOLD) return velocityX > 0 ? 1 : 0;
  return progress > 0.5 ? 1 : 0;
}
