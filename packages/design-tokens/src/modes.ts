/**
 * mode = platform × scheme。四档并排，同名 token 在不同 mode 取不同值。
 *
 * 同一份 token 源同时服务 web（CSS 变量）与 mobile（RN 数值）。web 消费
 * `theme.css`，mobile 后续由 HERD-15 生成 RN 调色板。
 */
export const MODES = ["web-dark", "web-light", "mobile-dark", "mobile-light"] as const;
export type Mode = (typeof MODES)[number];

export type Platform = "web" | "mobile";
export type Scheme = "dark" | "light";

export function modeOf(platform: Platform, scheme: Scheme): Mode {
  return `${platform}-${scheme}`;
}

/**
 * 该 mode 下这个壳没有这个槽。必须写理由，不能靠漏写 key 表达。
 * web 生成 CSS 时跳过；mobile 生成调色板时跳过。
 */
export interface Absent {
  readonly absent: string;
}

export function absent(reason: string): Absent {
  return { absent: reason };
}

export type TokenValue = string | Absent;

/** 四档必须齐全：少写任何一个 mode，tsc 报错。 */
export type ModeValues = Readonly<Record<Mode, TokenValue>>;

export function isAbsent(value: TokenValue): value is Absent {
  return typeof value === "object" && "absent" in value;
}

/** 某档的字面量；absent 返回 undefined（该壳不产出这个槽）。 */
export function resolveTokenValue(value: TokenValue): string | undefined {
  return isAbsent(value) ? undefined : value;
}
