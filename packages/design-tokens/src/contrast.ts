/**
 * 对比度元数据（ADR-0184 决策 4）：文字类 token 声明自己画在哪些面上、按什么角色量阈值。
 * 合一对比度闸（`contrast.test.ts`）枚举 mode × token × 承载面断言，涨跌类再遍历三档 × 冷暖。
 */
import type { Mode, Platform } from "./modes";

/**
 * WCAG 2.x：正文 4.5:1；大字 / 图标 / 控件边界 3:1（1.4.3 / 1.4.11）。
 * `disabled`：WCAG 豁免 inactive 组件，Sigla 仍守 3:1——禁用态文案在告诉用户下一步做什么（SIGLA-548 ③）。
 */
export type ContrastRole = "text" | "large-text" | "icon" | "control-edge" | "disabled";

export const CONTRAST_MIN: Readonly<Record<ContrastRole, number>> = {
  text: 4.5,
  "large-text": 3,
  icon: 3,
  "control-edge": 3,
  disabled: 3,
};

/**
 * 承载面：token 名，或「某色按 alpha 叠在某面上」的合成面（Tailwind `bg-success/15` 这类 tint）。
 * 省略 `alpha` = 按 tint 自身的透明度叠（半透明填充 `fill*` 落在某个面上）。
 */
export type Surface =
  string | { readonly tint: string; readonly alpha?: number; readonly over: string };

/**
 * 有意保留的不达标 pair：必须写理由，并给一条仍要守住的下限。
 * 闸会反查——waiver 覆盖的 pair 若其实已达标，红（waiver 过期要删）。
 */
export interface ContrastWaiver {
  readonly reason: string;
  readonly min: number;
  /** 只豁免这些 mode；缺省 = 该要求适用的全部 mode。 */
  readonly modes?: readonly Mode[];
}

export interface ContrastRequirement {
  readonly on: readonly Surface[];
  /** 缺省 `text`。 */
  readonly role?: ContrastRole;
  /** 高于角色阈值的额外要求（如主文字 7:1）。 */
  readonly min?: number;
  /** 只在这个壳量（两壳承载面不同时用，如 on-fill：web 填充 = `long`，mobile 填充 = `long-fill`）。 */
  readonly platform?: Platform;
  readonly contrastWaiver?: ContrastWaiver;
}
