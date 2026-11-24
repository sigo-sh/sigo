/**
 * 动效 token（ADR-0246）。两壳共用一份刻度：web 产出 CSS 变量 + `@herdbeat/design-tokens` 的 TS 常量，
 * mobile 产出 `motion.generated.ts` 给 `ui/foundation/motionTokens.ts` 按组件语义取档。
 *
 * 取值形态对齐 W3C Design Tokens Community Group 格式（DTCG）：时长 = `duration` 类型
 * `{ value, unit: "ms" }`，缓动 = `cubicBezier` 类型 `[x1, y1, x2, y2]`。弹簧 DTCG 没有对应类型，
 * 单独放在 `MOTION_SPRING`（只给 web 的 motion 用；mobile 的 CSS transition 没有物理弹簧）。
 *
 * 口径（Motion 官方 best-practices，ADR-0246「为什么」）：
 * - 交易界面不要可见过冲——缓动的 y 落在 [0, 1]，弹簧过冲 ≤ 1%（`tooling/tests/design-tokens.test.mjs` 机器把关）。
 * - 小元素 150–300ms，大面板最多约 400ms；循环动画（骨架呼吸）单列 `pulse`。
 */

export interface Duration {
  readonly value: number;
  readonly unit: "ms";
}

export type CubicBezier = readonly [x1: number, y1: number, x2: number, y2: number];

const ms = (value: number): Duration => ({ value, unit: "ms" });

export const MOTION_DURATION: {
  readonly instant: Duration;
  readonly fast: Duration;
  readonly base: Duration;
  readonly moderate: Duration;
  readonly slow: Duration;
  readonly surface: Duration;
  readonly pulse: Duration;
} = {
  instant: ms(100),
  fast: ms(150),
  base: ms(200),
  moderate: ms(250),
  slow: ms(300),
  surface: ms(400),
  pulse: ms(2000),
} as const satisfies Readonly<Record<string, Duration>>;

export const MOTION_DURATION_USAGE: Readonly<Record<keyof typeof MOTION_DURATION, string>> = {
  instant: "Cross-fades the eye should barely notice (remote logo swap, hover tint).",
  fast: "Small fades and press feedback: content fade, popover content.",
  base: "Default for small elements: indicators, chevrons, expand/collapse of a row, label float.",
  moderate: "Toggles and segmented pills that slide across their track; sheet enter.",
  slow: "Larger in-page movement: panel slide, list item reorder.",
  surface: "Full surfaces (drawer, full-screen sheet). Upper bound for UI motion.",
  pulse: "One cycle of an infinite loop (skeleton breathing). Not for state changes.",
} as const satisfies Readonly<Record<keyof typeof MOTION_DURATION, string>>;

export const MOTION_EASING: {
  /** 元素留在屏上、只是换状态（Tailwind 默认 `ease-in-out` 同值）。 */
  readonly standard: readonly [0.4, 0, 0.2, 1];
  /** 进场 / 展开：快出、软停（CSS `ease-out` 与 motion `"easeOut"` 同值）。 */
  readonly enter: readonly [0, 0, 0.58, 1];
  /** 退场 / 收起：慢起、快走（CSS `ease-in`）。 */
  readonly exit: readonly [0.42, 0, 1, 1];
  /** 强调进场：比 `enter` 更早到位，给浮动 label、滑块这类要「立刻跟手」的位移。 */
  readonly emphasized: readonly [0.22, 0.7, 0.24, 1];
  /** 循环呼吸（Tailwind `animate-pulse` 原值）。 */
  readonly pulse: readonly [0.4, 0, 0.6, 1];
} = {
  /** 元素留在屏上、只是换状态（Tailwind 默认 `ease-in-out` 同值）。 */
  standard: [0.4, 0, 0.2, 1],
  /** 进场 / 展开：快出、软停（CSS `ease-out` 与 motion `"easeOut"` 同值）。 */
  enter: [0, 0, 0.58, 1],
  /** 退场 / 收起：慢起、快走（CSS `ease-in`）。 */
  exit: [0.42, 0, 1, 1],
  /** 强调进场：比 `enter` 更早到位，给浮动 label、滑块这类要「立刻跟手」的位移。 */
  emphasized: [0.22, 0.7, 0.24, 1],
  /** 循环呼吸（Tailwind `animate-pulse` 原值）。 */
  pulse: [0.4, 0, 0.6, 1],
} as const satisfies Readonly<Record<string, CubicBezier>>;

export const MOTION_EASING_USAGE: Readonly<Record<keyof typeof MOTION_EASING, string>> = {
  standard: "State change of an element that stays on screen (color, position within its track).",
  enter: "Elements appearing or expanding.",
  exit: "Elements leaving or collapsing.",
  emphasized:
    "Movement that must feel attached to the input: floating label, toggle thumb, side pill.",
  pulse: "Infinite loops only (skeleton).",
} as const satisfies Readonly<Record<keyof typeof MOTION_EASING, string>>;

export interface Spring {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;
}

/** motion（web）的物理弹簧档；可被打断的位移（拨动切换器）用弹簧，不用时长 + 缓动。 */
export const MOTION_SPRING: {
  /** 阻尼比 ≈ 0.88，过冲约 0.3%（肉眼不可见）、约 250ms 结算——对应 mobile `moderate` + `emphasized`。 */
  readonly snappy: {
    readonly stiffness: 400;
    readonly damping: 35;
    readonly mass: 1;
  };
} = {
  /** 阻尼比 ≈ 0.88，过冲约 0.3%（肉眼不可见）、约 250ms 结算——对应 mobile `moderate` + `emphasized`。 */
  snappy: { stiffness: 400, damping: 35, mass: 1 },
} as const satisfies Readonly<Record<string, Spring>>;

export const MOTION_SPRING_USAGE: Readonly<Record<keyof typeof MOTION_SPRING, string>> = {
  snappy: "Interruptible slides on web: buy/sell pill, segmented indicator.",
} as const satisfies Readonly<Record<keyof typeof MOTION_SPRING, string>>;
