// CLDR 复数规则表 —— registry 里 17 个受支持 locale 对应的 16 种语言，cardinal + ordinal 全覆盖。
//
// 为什么自带而不是 polyfill：`apps/mobile` 的 Hermes 没有 `Intl.PluralRules`，而 Lingui 运行时
// 直接 `new Intl.PluralRules(...)`（`@lingui/core/dist/index.mjs:79,82`）。补这一项原先要拖
// `@formatjs` 五模块 + 16 份 locale-data ≈ 539 KiB（Atlas 实测）；复数规则本身是**静态数据**，
// 每语言一个判定函数就够（ADR-0127，事实底座 docs/spikes/mobile-rn-libs/plural-rules-FINDINGS.md）。
//
// 🔒 规则表落在本包而不是壳里，是 ADR-0094 的硬约束：「支持哪些 locale」只有这一个真相源，
// 加语言时 `Record<PluralRuleKey, …>` 让 tsc 直接报缺规则，不会再出现第二份长度不同的语言清单。
//
// 每条规则的注释即 **CLDR 规则原文**，逐字抄自 CLDR 48 的
// `cldr-json/cldr-core/supplemental/{plurals,ordinals}.json`
// （https://github.com/unicode-org/cldr-json/blob/main/cldr-json/cldr-core/supplemental/plurals.json）。
// 改规则前先对该文件，别凭印象。操作数语义见 UTS #35 §Language Plural Rules
// （https://www.unicode.org/reports/tr35/tr35-numbers.html#Language_Plural_Rules）。

import type { Locale } from "./index";

/** CLDR 复数类别（LDML plural rule）。 */
export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";

/** 基数（`{n, plural, …}`）还是序数（`{n, selectordinal, …}`）。 */
export type PluralType = "cardinal" | "ordinal";

type LanguageOf<T extends string> = T extends `${infer Language}-${string}` ? Language : T;

/**
 * 受支持 locale 对应的语言子标签全集。
 *
 * 复数规则**多数**按语言分：`zh-CN` / `zh-TW` 共用 `zh` 一条。
 * 由 `Locale` 派生 ⇒ registry 加一个语言，下面两张表少一条就是 tsc 报错。
 */
export type Language = LanguageOf<Locale>;

/**
 * 有**自己**一套规则、不跟语言走的 locale。
 *
 * 🔴 CLDR 的规则键不全是语言：`pt_PT` 与 `pt` 是两条不同的规则（`one: i = 1 and v = 0`
 * vs `one: i = 0..1`）⇒ 葡语 `0` 在巴西葡语是 `one`、在欧洲葡语是 `other`。见 CLDR 47
 * language_plural_rules 图表（https://www.unicode.org/cldr/charts/47/supplemental/language_plural_rules.html）
 * 的 "Portuguese (pt)" 与 "European Portuguese (pt_PT)" 两行，ICU 77 / Node 25 的
 * `new Intl.PluralRules("pt-PT")` 也确实解析到 `pt-PT` 而不是 `pt`。
 *
 * ⚠️ 这一条正是旧实装错的地方：`bootstrap.ts` 只预置了 `@formatjs/…/locale-data/pt.js`
 * （该包另有一份 `pt-PT.js`），于是 `pt-PT` 回退到 `pt` 的规则——静默选错类别。
 *
 * 注：`cldr-json` 的 `plurals.json` **不含**任何带区域的键（47 / 48 两版实测），
 * 抄这一条要看图表或 `plurals.xml`，别只看 JSON。
 */
type LocaleWithOwnRules = "pt-PT";

/** 规则表的键：语言子标签，外加少数有自己规则的 locale。 */
export type PluralRuleKey = Language | LocaleWithOwnRules;

/**
 * CLDR 复数操作数（UTS #35 §Language Plural Rules 的 n / i / v / f）。
 *
 * 取值口径 = `Intl.PluralRules.prototype.select` 的默认选项（`minimumFractionDigits: 0`、
 * `maximumFractionDigits: 3`）格式化之后再取——**不是**对原始 double 取。这是规范要求：
 * `select(1.0)` 在 en 下是 `one`（格式化成 `"1"`，v=0）而不是 `other`。
 *
 * **只收 CLDR 规则里真被用到的四个**。未纳入的三个各有理由：
 * - `w` / `t`（去尾零的小数位数 / 整数值）：本仓 16 种语言一条规则都没用到，将来用上了再加。
 * - `e`（compact 记数法指数）：`select()` 只吃 standard 记数法，它**恒为 0** ⇒ es / fr / it / pt 的
 *   `many` 原文里 `e = 0` 恒真、`e != 0..5` 恒假，落到代码里就是死支。收敛写法见 `isRomanceCompactMany`。
 */
export type PluralOperands = {
  /** 绝对值（格式化后）。 */
  readonly n: number;
  /** 整数部分。 */
  readonly i: number;
  /** 可见小数位数（含尾零）。 */
  readonly v: number;
  /** 可见小数位（含尾零）作为整数，如 `1.50` → 50。 */
  readonly f: number;
};

/** `Intl.PluralRules` 的默认 `maximumFractionDigits`（`minimumFractionDigits` 默认 0 ⇒ 去尾零）。 */
const MAX_FRACTION_DIGITS = 3;

/** `Number#toString` 从 1e21 起回退科学计数法；该量级的 double 本就没有小数位。 */
const PLAIN_NOTATION_LIMIT = 1e21;

/**
 * 十进制串按 halfExpand 舍到 `MAX_FRACTION_DIGITS` 位（`Intl` 的默认 `roundingMode`）。
 *
 * 🔴 **必须在十进制串上做，不能用 `Number#toFixed`**：`toFixed` 按 double 的**精确二进制**展开定舍入，
 * 而 ICU 按 double 的**最短往返十进制**（= `String(value)`）定。`1.0005` 的 double 实际是
 * 1.000499999999999989…，`toFixed(3)` 给 `"1.000"`（v=0 ⇒ ru 会答 `one`），ICU 给 `"1.001"`
 * （v=3 ⇒ `other`）。本仓实测过这一条差分，别「顺手简化回 toFixed」。
 */
function roundFractionHalfExpand(
  integerText: string,
  fractionText: string,
): { integerText: string; fractionText: string } {
  if (fractionText.length <= MAX_FRACTION_DIGITS) return { integerText, fractionText };

  const kept = fractionText.slice(0, MAX_FRACTION_DIGITS);
  const roundsUp = (fractionText[MAX_FRACTION_DIGITS] ?? "0") >= "5";
  if (!roundsUp) return { integerText, fractionText: kept };

  // 整数部分与保留的小数位拼成一个十进制串 +1，再切回去（进位可能跨过小数点：0.9996 → 1.000）。
  const digits = [...`${integerText}${kept}`];
  let index = digits.length - 1;
  while (index >= 0) {
    const digit = Number(digits[index]) + 1;
    digits[index] = String(digit % 10);
    if (digit < 10) break;
    index -= 1;
  }
  const carried = index < 0 ? `1${digits.join("")}` : digits.join("");

  return {
    integerText: carried.slice(0, carried.length - MAX_FRACTION_DIGITS),
    fractionText: carried.slice(carried.length - MAX_FRACTION_DIGITS),
  };
}

/**
 * 按 `Intl.PluralRules` 默认选项把数值化成 CLDR 操作数。
 *
 * 非有限值返回 `null`（规范：`select(NaN)` / `select(Infinity)` 一律 `other`）。
 */
function toPluralOperands(value: number): PluralOperands | null {
  if (!Number.isFinite(value)) return null;

  const absolute = Math.abs(value);
  // ≥1e21：`i` 早已越过 Number.MAX_SAFE_INTEGER，谈不上精确取模；复数计数不会走到这一档。
  if (absolute >= PLAIN_NOTATION_LIMIT) {
    return { n: absolute, i: absolute, v: 0, f: 0 };
  }

  const text = String(absolute);
  // <1e-6 时 `String` 也回退科学计数法（`1e-7`）；这一档舍到 3 位必然是 0。
  if (text.includes("e")) return { n: 0, i: 0, v: 0, f: 0 };

  const [rawIntegerText = "0", rawFractionText = ""] = text.split(".");
  const { integerText, fractionText } = roundFractionHalfExpand(rawIntegerText, rawFractionText);
  // minimumFractionDigits 默认 0 ⇒ 尾零不可见，v 要按去尾零之后的长度算。
  const visibleFractionText = fractionText.replace(/0+$/, "");

  return {
    n:
      visibleFractionText.length === 0
        ? Number(integerText)
        : Number(`${integerText}.${visibleFractionText}`),
    i: Number(integerText),
    v: visibleFractionText.length,
    f: visibleFractionText.length === 0 ? 0 : Number(visibleFractionText),
  };
}

type PluralRule = (operands: PluralOperands) => PluralCategory;

/**
 * 罗曼语族（es / fr / it / pt / pt-PT）共用的 `many` 判定。
 *
 * CLDR 原文：`many: e = 0 and i != 0 and i % 1000000 = 0 and v = 0 or e != 0..5`。
 * `e` 恒为 0（见 `PluralOperands`）⇒ 前半支的 `e = 0` 恒真、后半支 `e != 0..5` 恒假，
 * 化简后就是下面这一行。**别把 `e` 加回来**——那是一个永远走不到的分支。
 */
function isRomanceCompactMany({ i, v }: PluralOperands): boolean {
  return i !== 0 && i % 1000000 === 0 && v === 0;
}

/** 只有 `other` 一类的语言（CJK、泰、越、马来、印尼……）。 */
const otherOnly: PluralRule = () => "other";

/** 基数规则。注释为 CLDR `plurals.json` 原文。 */
const CARDINAL_RULES: Readonly<Record<PluralRuleKey, PluralRule>> = {
  // one: i = 1 and v = 0
  en: ({ i, v }) => (i === 1 && v === 0 ? "one" : "other"),
  // one: i = 1 and v = 0
  de: ({ i, v }) => (i === 1 && v === 0 ? "one" : "other"),
  // one: n = 1
  tr: ({ n }) => (n === 1 ? "one" : "other"),
  // one: n = 1
  // many: e = 0 and i != 0 and i % 1000000 = 0 and v = 0 or e != 0..5
  es: (operands) => {
    if (isRomanceCompactMany(operands)) return "many";
    return operands.n === 1 ? "one" : "other";
  },
  // one: i = 0,1
  // many: e = 0 and i != 0 and i % 1000000 = 0 and v = 0 or e != 0..5
  fr: (operands) => {
    if (isRomanceCompactMany(operands)) return "many";
    return operands.i === 0 || operands.i === 1 ? "one" : "other";
  },
  // one: i = 0..1
  // many: e = 0 and i != 0 and i % 1000000 = 0 and v = 0 or e != 0..5
  pt: (operands) => {
    if (isRomanceCompactMany(operands)) return "many";
    return operands.i === 0 || operands.i === 1 ? "one" : "other";
  },
  // pt_PT（欧洲葡语，与上面的 `pt` 是两条不同规则，见 LocaleWithOwnRules）
  // one: i = 1 and v = 0
  // many: e = 0 and i != 0 and i % 1000000 = 0 and v = 0 or e != 0..5
  "pt-PT": (operands) => {
    if (isRomanceCompactMany(operands)) return "many";
    return operands.i === 1 && operands.v === 0 ? "one" : "other";
  },
  // one: i = 1 and v = 0
  // many: e = 0 and i != 0 and i % 1000000 = 0 and v = 0 or e != 0..5
  it: (operands) => {
    if (isRomanceCompactMany(operands)) return "many";
    return operands.i === 1 && operands.v === 0 ? "one" : "other";
  },
  // one: v = 0 and i % 10 = 1 and i % 100 != 11
  // few: v = 0 and i % 10 = 2..4 and i % 100 != 12..14
  // many: v = 0 and i % 10 = 0 or v = 0 and i % 10 = 5..9 or v = 0 and i % 100 = 11..14
  ru: ({ i, v }) => {
    if (v !== 0) return "other";
    const mod10 = i % 10;
    const mod100 = i % 100;
    if (mod10 === 1 && mod100 !== 11) return "one";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "few";
    return "many";
  },
  // one: v = 0 and i = 1,2,3 or v = 0 and i % 10 != 4,6,9 or v != 0 and f % 10 != 4,6,9
  fil: ({ i, v, f }) => {
    if (v === 0 && (i === 1 || i === 2 || i === 3)) return "one";
    const mod10 = v === 0 ? i % 10 : f % 10;
    return mod10 !== 4 && mod10 !== 6 && mod10 !== 9 ? "one" : "other";
  },
  zh: otherOnly,
  ja: otherOnly,
  ko: otherOnly,
  th: otherOnly,
  vi: otherOnly,
  ms: otherOnly,
  id: otherOnly,
};

/** 序数规则。注释为 CLDR `ordinals.json` 原文。仓内当前无 `selectordinal` 用法，先备齐免得日后静默走 `other`。 */
const ORDINAL_RULES: Readonly<Record<PluralRuleKey, PluralRule>> = {
  // one: n % 10 = 1 and n % 100 != 11
  // two: n % 10 = 2 and n % 100 != 12
  // few: n % 10 = 3 and n % 100 != 13
  en: ({ n }) => {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return "one";
    if (mod10 === 2 && mod100 !== 12) return "two";
    if (mod10 === 3 && mod100 !== 13) return "few";
    return "other";
  },
  // many: n = 11,8,80,800
  it: ({ n }) => (n === 8 || n === 11 || n === 80 || n === 800 ? "many" : "other"),
  // one: n = 1
  fr: ({ n }) => (n === 1 ? "one" : "other"),
  // one: n = 1
  fil: ({ n }) => (n === 1 ? "one" : "other"),
  // one: n = 1
  vi: ({ n }) => (n === 1 ? "one" : "other"),
  // one: n = 1
  ms: ({ n }) => (n === 1 ? "one" : "other"),
  de: otherOnly,
  es: otherOnly,
  tr: otherOnly,
  pt: otherOnly,
  // 序数上 pt_PT 与 pt 相同（都只有 other），但键必须齐——基数那边它们不同。
  "pt-PT": otherOnly,
  ru: otherOnly,
  zh: otherOnly,
  ja: otherOnly,
  ko: otherOnly,
  th: otherOnly,
  id: otherOnly,
};

/** 小写标签 → 规则键。整表小写一次，省得每次解析都遍历。 */
const RULE_KEYS_BY_LOWERCASE_TAG: ReadonlyMap<string, PluralRuleKey> = new Map(
  Object.keys(CARDINAL_RULES).map((key) => [key.toLowerCase(), key as PluralRuleKey]),
);

/**
 * BCP-47 标签 → 规则键；无规则返回 `undefined`。
 *
 * 先试整条标签（`pt-PT` 有自己的规则），再退到语言子标签（`zh-Hans-CN` → `zh`）。
 * 不做 CLDR legacy 别名映射（`iw` 不映成 `he`）——本仓 17 个 locale 都不触及该差分，
 * 与 `Intl.getCanonicalLocales` 走 Hermes 原生的口径一致
 * （SIGLA-655 / docs/spikes/mobile-rn-libs/datetime-intl-FINDINGS.md §4.3）。
 */
export function resolvePluralRuleKey(tag: string): PluralRuleKey | undefined {
  const exact = RULE_KEYS_BY_LOWERCASE_TAG.get(tag.toLowerCase());
  if (exact !== undefined) return exact;
  const [language = ""] = tag.split("-");
  return RULE_KEYS_BY_LOWERCASE_TAG.get(language.toLowerCase());
}

/**
 * 选出某规则键在给定数值下的 CLDR 复数类别。
 *
 * 语义对齐 `Intl.PluralRules.prototype.select`：按默认数字格式化选项取操作数，
 * 非有限值一律 `other`。
 */
export function selectPluralCategory(
  key: PluralRuleKey,
  value: number,
  type: PluralType,
): PluralCategory {
  const operands = toPluralOperands(value);
  if (operands === null) return "other";
  return type === "ordinal" ? ORDINAL_RULES[key](operands) : CARDINAL_RULES[key](operands);
}
