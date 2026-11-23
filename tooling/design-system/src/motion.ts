// 动效 token 产物（ADR-0246）：
// - web CSS 变量（`--duration-*` / `--ease-*`）由 web.ts 并进 theme.css；
// - packages/uikit/src/motion/tokens.generated.ts——motion 用的秒 / 缓动数组 / 弹簧，经 `@sigla/uikit/motion` 导出；
// - apps/mobile/src/platform/theme/motion.generated.ts——ms / 缓动数组，`ui/foundation/motionTokens.ts` 按组件语义取档。
import { MOTION_DURATION, MOTION_EASING, MOTION_SPRING } from "@sigla/design-tokens";

import { GENERATED_BANNER } from "./resolve";

type Declarations = [name: string, value: string][];

function cssCubicBezier([x1, y1, x2, y2]: readonly number[]): string {
  return `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`;
}

/** `:root` 的时长与缓动变量（不随主题变）。 */
export function webMotionDeclarations(): Declarations {
  return [
    ...Object.entries(MOTION_DURATION).map(([name, d]): [string, string] => [
      `duration-${name}`,
      `${d.value}${d.unit}`,
    ]),
    ...Object.entries(MOTION_EASING).map(([name, curve]): [string, string] => [
      `ease-${name}`,
      cssCubicBezier(curve),
    ]),
  ];
}

/**
 * `@theme inline` 桥：Tailwind v4 的 `--ease-*` 命名空间 → `ease-standard` / `ease-enter` … utility。
 * 同名变量不能写成 `var(--ease-x)`（自引用成环），照圆角的做法把字面量 inline 进 utility。
 */
export function webMotionBridge(): Declarations {
  return Object.entries(MOTION_EASING).map(([name, curve]): [string, string] => [
    `ease-${name}`,
    cssCubicBezier(curve),
  ]);
}

function durationsIn(unit: "s" | "ms"): Record<string, number> {
  return Object.fromEntries(
    Object.entries(MOTION_DURATION).map(([name, d]) => [
      name,
      unit === "s" ? d.value / 1000 : d.value,
    ]),
  );
}

export function renderUikitMotionTokens(): string {
  return [
    `// ${GENERATED_BANNER}.`,
    "// 源：packages/design-tokens/src/motion.ts（ADR-0246）；改值改源后重新生成：pnpm tokens:generate",
    "",
    "/** 时长（秒，motion `transition.duration` 的单位）。 */",
    `export const motionDuration = ${JSON.stringify(durationsIn("s"))} as const;`,
    "",
    "/** 三次贝塞尔缓动，直接喂 motion `transition.ease`。 */",
    `export const motionEasing = ${JSON.stringify(MOTION_EASING)} as const;`,
    "",
    '/** 物理弹簧，用法 `{ type: "spring", ...motionSpring.snappy }`。 */',
    `export const motionSpring = ${JSON.stringify(MOTION_SPRING)} as const;`,
    "",
  ].join("\n");
}

export function renderMobileMotion(): string {
  return [
    `// ${GENERATED_BANNER}.`,
    "// 源：packages/design-tokens/src/motion.ts（ADR-0246）；改值改源后重新生成：pnpm tokens:generate",
    "",
    "/** 时长（ms）。 */",
    `export const generatedMotionDurations = ${JSON.stringify(durationsIn("ms"))} as const;`,
    "",
    "/** 三次贝塞尔控制点，`motionTokens.ts` 用 Reanimated `cubicBezier(...)` 包一层。 */",
    `export const generatedMotionEasings = ${JSON.stringify(MOTION_EASING)} as const;`,
    "",
  ].join("\n");
}
