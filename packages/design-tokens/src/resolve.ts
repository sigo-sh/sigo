/**
 * 把语义色 token 在某个 mode 下落成 sRGB，供对比度闸与面阶梯闸使用。
 * `var(--x)` 按同 mode 重解析。默认读 `COLOR_TOKENS`；闸的单测可传入构造的词表。
 */
import { parseColor, type Rgba } from "./color.ts";
import { resolveTokenValue, type Mode } from "./modes.ts";
import { COLOR_TOKENS, type ColorToken } from "./semantic.ts";

/** 按名字查的色 token 词表。 */
export type ColorTokenTable = Readonly<Record<string, ColorToken>>;

const DEFAULT_TABLE: ColorTokenTable = COLOR_TOKENS;

function tokenOf(name: string, table: ColorTokenTable): ColorToken {
  const token = table[name];
  if (!token) throw new Error(`未知 token：${name}`);
  return token;
}

/** 该 mode 下 token 的字面量；absent 返回 undefined。 */
export function tokenLiteral(
  name: string,
  mode: Mode,
  table: ColorTokenTable = DEFAULT_TABLE,
): string | undefined {
  return resolveTokenValue(tokenOf(name, table).values[mode]);
}

/** 该 mode 下 token 的颜色；absent（或引用链上有 absent）返回 undefined。 */
export function tokenColor(
  name: string,
  mode: Mode,
  table: ColorTokenTable = DEFAULT_TABLE,
): Rgba | undefined {
  try {
    return parseColor(tokenLiteral(name, mode, table) ?? missing(), (ref: string) => {
      const value = tokenLiteral(ref, mode, table);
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
