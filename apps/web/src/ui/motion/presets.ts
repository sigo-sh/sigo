/**
 * 动效预设：调用点写 `<m.div {...presence.fade} />` 或 `transition={transitions.enter}`，
 * 不写时长、缓动、弹簧字面量（`sigo/motion` 会拦）。全部取值从 `./tokens.ts` 推导。
 *
 * 口径（ADR-0010）：进场用 `enter` 缓动，离场更短并用 `exit` 缓动；可被打断的位移用弹簧；
 * 位移和缩放幅度保持很小，系统「减少动态效果」下只剩透明度变化。
 */
import type { MotionProps, Transition } from "motion/react";

import { motionDuration, motionEasing, motionSpring } from "./tokens.ts";

export const transitions = {
  /** 元素留在屏上、只是换状态。MotionProvider 的默认档。 */
  standard: { duration: motionDuration.base, ease: motionEasing.standard },
  /** 出现、展开。 */
  enter: { duration: motionDuration.base, ease: motionEasing.enter },
  /** 离开、收起：比进场短，不拖住用户。 */
  exit: { duration: motionDuration.fast, ease: motionEasing.exit },
  /** 整块面板（抽屉、整页切换）。UI 动效上限。 */
  surface: { duration: motionDuration.surface, ease: motionEasing.enter },
  /** 要「跟手」的位移：滑块、分段指示条。 */
  emphasized: { duration: motionDuration.moderate, ease: motionEasing.emphasized },
  /** 可被打断的位移（layoutId 指示条、拨动开关）。 */
  spring: { type: "spring", ...motionSpring.snappy },
} as const satisfies Record<string, Transition>;

export const defaultTransition: Transition = transitions.standard;

type PresencePreset = Required<Pick<MotionProps, "initial" | "animate" | "exit">>;

/** 进出场成套属性，配 `AnimatePresence` 用；位移单位是 px，幅度刻意很小。 */
export const presence = {
  fade: {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: transitions.enter },
    exit: { opacity: 0, transition: transitions.exit },
  },
  /** 列表项、横幅、提示：轻微上浮进场。 */
  rise: {
    initial: { opacity: 0, y: 4 },
    animate: { opacity: 1, y: 0, transition: transitions.enter },
    exit: { opacity: 0, y: 4, transition: transitions.exit },
  },
  /** 浮动小面板：从 96% 缩放进场。 */
  scale: {
    initial: { opacity: 0, scale: 0.96 },
    animate: { opacity: 1, scale: 1, transition: transitions.enter },
    exit: { opacity: 0, scale: 0.96, transition: transitions.exit },
  },
  /** 行内展开 / 收起；容器需要 `overflow-hidden`。 */
  collapse: {
    initial: { opacity: 0, height: 0 },
    animate: { opacity: 1, height: "auto", transition: transitions.enter },
    exit: { opacity: 0, height: 0, transition: transitions.exit },
  },
} as const satisfies Record<string, PresencePreset>;
