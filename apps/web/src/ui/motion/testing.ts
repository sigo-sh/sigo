import { MotionGlobalConfig } from "motion/react";

/**
 * Snaps all motion animations to their end state in unit tests and unmounts `AnimatePresence` exits immediately
 * so assertions do not wait on animations. Intended only for `ui/testing/setup.ts`; also applies outside `MotionProvider`.
 */
export function skipAnimationsInTests(): void {
  MotionGlobalConfig.skipAnimations = true;
}
