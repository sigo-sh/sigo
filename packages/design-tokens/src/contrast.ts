/**
 * 对比度元数据：文字类 token 声明自己画在哪些面、按什么角色量阈值。
 * 通用对比度闸会枚举 mode × token × 承载面断言。
 */
import type { Mode, Platform } from "./modes.js";

/**
 * WCAG 2.x：正文 4.5:1；大字 / 图标 / 控件边界 3:1。
 */
export type ContrastRole = "text" | "large-text" | "icon" | "control-edge" | "disabled";

export const CONTRAST_MIN: Readonly<Record<ContrastRole, number>> = {
  text: 4.5,
  "large-text": 3,
  icon: 3,
  "control-edge": 3,
  disabled: 3,
};

/** 承载面：token 名，或「某色按 alpha 叠在某面上」的合成面。 */
export type Surface =
  | string
  | { readonly tint: string; readonly alpha?: number; readonly over: string };

export interface ContrastWaiver {
  readonly reason: string;
  readonly min: number;
  readonly modes?: readonly Mode[];
}

export interface ContrastRequirement {
  readonly on: readonly Surface[];
  readonly role?: ContrastRole;
  readonly min?: number;
  readonly platform?: Platform;
  readonly contrastWaiver?: ContrastWaiver;
}
