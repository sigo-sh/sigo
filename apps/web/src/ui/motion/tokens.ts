/**
 * motion 用的 token 投影：时长从 design-tokens 的毫秒换算成 motion `transition.duration`
 * 需要的秒，缓动与弹簧直接复用同一份值。
 *
 * `tokens.test.ts` 断言这里与 `@herdbeat/design-tokens` 保持同步；改 token 只需改源。
 */
import type { Duration } from "@herdbeat/design-tokens";
import { MOTION_DURATION, MOTION_EASING, MOTION_SPRING } from "@herdbeat/design-tokens";

const toSeconds = ({ value }: Duration) => value / 1000;

export const motionDuration = {
  instant: toSeconds(MOTION_DURATION.instant),
  fast: toSeconds(MOTION_DURATION.fast),
  base: toSeconds(MOTION_DURATION.base),
  moderate: toSeconds(MOTION_DURATION.moderate),
  slow: toSeconds(MOTION_DURATION.slow),
  surface: toSeconds(MOTION_DURATION.surface),
  pulse: toSeconds(MOTION_DURATION.pulse),
} as const;

export const motionEasing = MOTION_EASING;

export const motionSpring = MOTION_SPRING;
