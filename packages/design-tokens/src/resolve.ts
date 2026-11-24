/**
 * 把 `COLOR_TOKENS` 在某个 mode 下落成 sRGB，供对比度闸与面阶梯闸使用。
 * `var(--x)` 按同 mode 重解析。
 */
import { parseColor, type Rgba } from "./color.js";
import { resolveTokenValue, type Mode } from "./modes.js";
import { COLOR_TOKENS, type ColorToken } from "./semantic.js";

function tokenOf(name: string): ColorToken {
  const token = (COLOR_TOKENS as Readonly<Record<string, ColorToken>>)[name];
  if (!token) throw new Error(`未知 token：${name}`);
  return token;
}

/** 该 mode 下 token 的字面量；absent 返回 undefined。 */
export function tokenLiteral(name: string, mode: Mode): string | undefined {
  return resolveTokenValue(tokenOf(name).values[mode]);
}

/** 该 mode 下 token 的颜色；absent（或引用链上有 absent）返回 undefined。 */
export function tokenColor(name: string, mode: Mode): Rgba | undefined {
  try {
    return parseColor(tokenLiteral(name, mode) ?? missing(), (ref: string) => {
      const value = tokenLiteral(ref, mode);
      if (value === undefined) throw new AbsentRef(ref);
      return value;
    });
  } catch (error) {
    if (error instanceof AbsentRef) return undefined;
    throw error;
  }
}

function missing(): never {
  throw new AbsentRef("token");
}

class AbsentRef extends Error {
  constructor(name: string) {
    super(`引用了该 mode 下 absent 的 token：${name}`);
  }
}
