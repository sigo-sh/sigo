/**
 * 把 `COLOR_TOKENS` 在某个 mode 下落成 sRGB：`var(--x)` 按同 mode 重解析，涨跌类经注入的
 * `TradeResolver` 取值（本包不依赖 trade-settings）。供对比度闸与面阶梯闸用。
 */
import { parseColor, type Rgba } from "./color";
import { resolveTokenValue, type Mode, type TradeResolver } from "./modes";
import { COLOR_TOKENS, type ColorToken } from "./semantic";

/**
 * mobile 面作用域（ADR-0195 决策 3 / 4 + Addendum 2026-10-26）：屏型 `surface`（base = plain / grouped / chat）×
 * 层级 `level`（base / sheet 子树 elevated）。只有 mobile 面类 token 有覆写，取值优先级 elevated > grouped / chat > base。
 */
export type Level = "base" | "elevated";
export type ScreenSurface = "chat" | "grouped" | "plain";
export interface Scope {
  readonly surface: ScreenSurface;
  readonly level: Level;
}

export const BASE_SCOPE: Scope = { surface: "plain", level: "base" };
export const SCOPES: readonly Scope[] = [
  BASE_SCOPE,
  { surface: "grouped", level: "base" },
  { surface: "plain", level: "elevated" },
  { surface: "grouped", level: "elevated" },
  { surface: "chat", level: "base" },
  { surface: "chat", level: "elevated" },
];

export function scopeLabel({ surface, level }: Scope): string {
  return level === "elevated" ? `${surface} elevated` : surface;
}

/** 按 token 选涨跌解析器：`runtime` 槽跟配色档走，`outcome-*` 这类非 runtime 槽恒取默认档。 */
export type TradeResolverFor = (token: ColorToken) => TradeResolver;

function tokenOf(name: string): ColorToken {
  const token = (COLOR_TOKENS as Readonly<Record<string, ColorToken>>)[name];
  if (!token) throw new Error(`未知 token：${name}`);
  return token;
}

/** 该 mode 下 token 的字面量；absent 返回 undefined。 */
export function tokenLiteral(
  name: string,
  mode: Mode,
  tradeFor: TradeResolverFor,
  scope: Scope = BASE_SCOPE,
): string | undefined {
  const token = tokenOf(name);
  if (mode === "mobile-dark" || mode === "mobile-light") {
    const elevated = scope.level === "elevated" ? token.elevated?.[mode] : undefined;
    const screen =
      scope.surface === "grouped"
        ? token.grouped?.[mode]
        : scope.surface === "chat"
          ? token.chat?.[mode]
          : undefined;
    const scoped = elevated ?? screen;
    if (scoped !== undefined) return scoped;
  }
  return resolveTokenValue(token.values[mode], tradeFor(token));
}

/** 该 token 是否有任一作用域覆写（grouped / chat / elevated）。 */
export function isScoped(name: string): boolean {
  const token = tokenOf(name);
  return token.elevated !== undefined || token.grouped !== undefined || token.chat !== undefined;
}

/** 该 mode 下 token 的颜色；absent（或引用链上有 absent）返回 undefined。 */
export function tokenColor(
  name: string,
  mode: Mode,
  tradeFor: TradeResolverFor,
  scope: Scope = BASE_SCOPE,
): Rgba | undefined {
  const literal = tokenLiteral(name, mode, tradeFor, scope);
  if (literal === undefined) return undefined;
  try {
    return parseColor(literal, (ref) => {
      const value = tokenLiteral(ref, mode, tradeFor, scope);
      if (value === undefined) throw new AbsentRef(ref);
      return value;
    });
  } catch (error) {
    if (error instanceof AbsentRef) return undefined;
    throw error;
  }
}

class AbsentRef extends Error {
  constructor(name: string) {
    super(`引用了该 mode 下 absent 的 token：${name}`);
  }
}
