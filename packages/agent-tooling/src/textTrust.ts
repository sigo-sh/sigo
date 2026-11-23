import { z } from "zod";

import { DecimalStringSchema } from "@sigla/shared-kernel/server";

// venue tool 出参字符串的三级信任（ADR-0220 §1 §3）：tool 在出参 zod 上逐字段声明，外壳构建器（`venueOutput.ts`）按声明
// 统一清洗 / 包装 / 算污染位，tool 实现代码不能自己决定。
// - (a) `structured`：数值、枚举、协议 ID、地址、时间——可信，原样输出；
// - (b) `symbol`：短标识（HL spot token `name`、ERC-20 / SPL `symbol`）——白名单清洗，不过降 (c)（fail-closed）；
// - (c) `untrusted`：第三方自由文本——nonce 包装，非空即污染。
// 枚举 / 字面量 / ISO 时间 / `DecimalStringSchema` 天然是 (a)，不用声明；其余漏声明的字符串按 (c) 处理，装配期另有闸
// （`undeclaredTextFields`）把漏声明挡在启动前。

export type TextTrust = "structured" | "symbol" | "untrusted";

export interface TextTrustMeta {
  readonly trust: TextTrust;
  /** (c) 的正文上限（码点数，不含标记）；(b) 降级时用 {@link SYMBOL_FALLBACK_MAX_CHARS}。 */
  readonly maxChars?: number;
  /**
   * 仅 (b)：本字段自己的白名单（邮箱、日历 id 一类有固定格式的标识）的正则源码，缺省 {@link SYMBOL_TEXT_PATTERN}。存源码不存
   * RegExp：zod registry 的元数据按可序列化形状收。
   */
  readonly pattern?: string;
}

export const TEXT_TRUST = z.registry<TextTrustMeta>();

/** (b) 白名单：字母数字与 `._-`，1 – 16 字符（HL mainnet `spotMeta` 实测 `name` 最长 6 字符，ADR-0220 Context）。 */
export const SYMBOL_TEXT_PATTERN = /^[A-Za-z0-9._-]{1,16}$/;
/** 某个 (b) 声明的白名单（字段自带的，或缺省的短标识白名单）。 */
export function symbolPatternOf(meta: TextTrustMeta): RegExp {
  return meta.pattern === undefined ? SYMBOL_TEXT_PATTERN : new RegExp(meta.pattern);
}
/** 短标识是否过 (b) 白名单（只给卡片挑「能原样显示」的字段用；出参的清洗 / 降级仍由外壳构建器统一执行）。 */
export function passesSymbolWhitelist(text: string): boolean {
  return SYMBOL_TEXT_PATTERN.test(text);
}
/** (b) 降 (c) 后的正文上限：清洗不过的短标识本就不该长。 */
export const SYMBOL_FALLBACK_MAX_CHARS = 64;
/** (c) 缺省正文上限。 */
export const UNTRUSTED_TEXT_DEFAULT_MAX_CHARS = 500;

/** (a)：协议 ID / 地址 / venue 原生标识（HL `coin`、`oid` 的字符串形态、地址）。 */
export function structuredText() {
  return z.string().register(TEXT_TRUST, { trust: "structured" });
}

/** (b)：短标识，白名单不过降 (c)。 */
export function symbolText() {
  return z.string().register(TEXT_TRUST, { trust: "symbol" });
}

/**
 * (b)：带自己格式白名单的标识（ADR-0292 §2：邮箱「按邮箱格式清洗后是 (b)」）。不过白名单同样降 (c)，正文上限
 * {@link SYMBOL_FALLBACK_MAX_CHARS}。白名单须锚定首尾、只放标识字符，不放空白与尖括号。
 */
export function patternText(pattern: RegExp) {
  return z.string().register(TEXT_TRUST, { trust: "symbol", pattern: pattern.source });
}

/** 邮箱（RFC 5322 的常见子集）：本地部分 1–64、域名 ≤ 190，只放标识字符。 */
export const EMAIL_TEXT_PATTERN = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;

/** (b)：邮箱地址。 */
export function emailText() {
  return patternText(EMAIL_TEXT_PATTERN);
}

/** (c)：第三方自由文本，非空即包装并污染上下文。 */
export function untrustedText(options: { readonly maxChars?: number } = {}) {
  return z.string().register(TEXT_TRUST, {
    trust: "untrusted",
    maxChars: options.maxChars ?? UNTRUSTED_TEXT_DEFAULT_MAX_CHARS,
  });
}

interface ZodInternals {
  readonly _zod: { readonly def: ZodDef };
}

interface ZodDef {
  readonly type: string;
  readonly format?: string;
  readonly innerType?: z.ZodType;
  readonly shape?: Readonly<Record<string, z.ZodType>>;
  readonly element?: z.ZodType;
  readonly options?: readonly z.ZodType[];
  readonly in?: z.ZodType;
}

export function defOf(schema: z.ZodType): ZodDef {
  return (schema as unknown as ZodInternals)._zod.def;
}

/** 包装类节点（nullable / optional / default / readonly …）里的内层 schema；不是包装节点 → undefined。 */
export function innerOf(schema: z.ZodType): z.ZodType | undefined {
  const def = defOf(schema);
  return def.innerType ?? (def.type === "pipe" ? def.in : undefined);
}

/**
 * 一个字符串节点的信任级：显式声明优先；有 `format`（ISO 时间等）或是规范十进制串 → (a)；漏声明 → `undefined`
 * （构建器按 (c) 处理，装配期闸据此报出路径）。
 */
export function declaredTrustOf(schema: z.ZodType): TextTrustMeta | undefined {
  const meta = TEXT_TRUST.get(schema);
  if (meta !== undefined) return meta;
  if (schema === DecimalStringSchema || defOf(schema).format !== undefined) {
    return { trust: "structured" };
  }
  return undefined;
}

/**
 * 装配期闸（ADR-0220 Consequences「漏声明的字符串字段默认按 (c) 处理，实现票落成闸」）：列出出参里没声明信任级的字符串
 * 字段路径（`a.b[].c`）。注册表对 connector 层 tool 断言它为空。
 */
export function undeclaredTextFields(schema: z.ZodType, path = ""): string[] {
  const inner = innerOf(schema);
  if (inner !== undefined) {
    return TEXT_TRUST.get(schema) === undefined ? undeclaredTextFields(inner, path) : [];
  }
  const def = defOf(schema);
  switch (def.type) {
    case "string":
      return declaredTrustOf(schema) === undefined ? [path] : [];
    case "object":
      return Object.entries(def.shape ?? {}).flatMap(([key, child]) =>
        undeclaredTextFields(child, path === "" ? key : `${path}.${key}`),
      );
    case "array":
      return def.element === undefined ? [] : undeclaredTextFields(def.element, `${path}[]`);
    case "union":
      return (def.options ?? []).flatMap((option) => undeclaredTextFields(option, path));
    default:
      return [];
  }
}
