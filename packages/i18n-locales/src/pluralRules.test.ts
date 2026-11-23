import { describe, expect, it } from "vitest";

import {
  resolvePluralRuleKey,
  selectPluralCategory,
  SUPPORTED_LOCALES,
  type Locale,
  type PluralCategory,
  type PluralType,
} from "./index";

// 自带 CLDR 复数规则表的对拍闸（ADR-0127）。
//
// **判官 = Node 自带的 `Intl.PluralRules`**（本机 Node 25 / ICU 77 / CLDR 47，`process.versions`
// 可查）——它就是 ICU 里那份 CLDR 数据，和我们抄规则原文用的是同一个源，且与被替掉的
// `@formatjs` 无关（第三方对拍在 apps/mobile 侧另有一份，见 apps/mobile/src/platform/i18n/）。
//
// ⚠️ 这里跑的是 full-ICU 的 Node，**任何 locale 都天然可用**——所以本闸能证的不是「RN 上能跑」，
// 而是「我们这张表和 CLDR 说的一样」。RN 侧的运行时证据只能上模拟器拿（FINDINGS §7）。

const TYPES: readonly PluralType[] = ["cardinal", "ordinal"];

/** 每个受支持 locale 期望出现的类别全集（CLDR 47，= `Intl.PluralRules().resolvedOptions().pluralCategories`）。 */
const EXPECTED_CATEGORIES: Readonly<Record<Locale, Readonly<Record<PluralType, string[]>>>> = {
  "en-US": { cardinal: ["one", "other"], ordinal: ["few", "one", "other", "two"] },
  "zh-CN": { cardinal: ["other"], ordinal: ["other"] },
  "zh-TW": { cardinal: ["other"], ordinal: ["other"] },
  "ko-KR": { cardinal: ["other"], ordinal: ["other"] },
  "ja-JP": { cardinal: ["other"], ordinal: ["other"] },
  "es-LA": { cardinal: ["many", "one", "other"], ordinal: ["other"] },
  "tr-TR": { cardinal: ["one", "other"], ordinal: ["other"] },
  "de-DE": { cardinal: ["one", "other"], ordinal: ["other"] },
  "fr-FR": { cardinal: ["many", "one", "other"], ordinal: ["one", "other"] },
  "it-IT": { cardinal: ["many", "one", "other"], ordinal: ["many", "other"] },
  "pt-PT": { cardinal: ["many", "one", "other"], ordinal: ["other"] },
  "fil-PH": { cardinal: ["one", "other"], ordinal: ["one", "other"] },
  "th-TH": { cardinal: ["other"], ordinal: ["other"] },
  "vi-VN": { cardinal: ["other"], ordinal: ["one", "other"] },
  "ms-MY": { cardinal: ["other"], ordinal: ["one", "other"] },
  "id-ID": { cardinal: ["other"], ordinal: ["other"] },
  "ru-RU": { cardinal: ["few", "many", "one", "other"], ordinal: ["other"] },
};

/**
 * 对拍样本。
 *
 * 覆盖每条规则真正分叉的地方：小整数（i = 0,1,2,3）· 各种 `% 10` / `% 100` 余数（ru / en 序数 /
 * fil）· 百万倍数（es/fr/it/pt 的 `many`）· 一位到三位小数（v / f 操作数）· `maximumFractionDigits: 3`
 * 的截断边界 · 负数。
 *
 * 🔴 **不含 ≥1e21**：那一档 `Number#toString` 回退科学计数法、`i` 也早已超出 `Number.MAX_SAFE_INTEGER`，
 * 三方（本表 / ICU / @formatjs）各算各的。复数计数不会走到那个量级，边界行为单独在下面钉死。
 */
function buildSamples(): readonly number[] {
  const samples = new Set<number>();
  for (let value = 0; value <= 1200; value += 1) samples.add(value);
  for (let tenths = 0; tenths <= 300; tenths += 1) samples.add(tenths / 10);
  for (let hundredths = 0; hundredths <= 200; hundredths += 1) samples.add(hundredths / 100);
  for (const value of [
    1_000_000, 2_000_000, 1_000_001, 999_999, 10_000_000, 123_456_789, 1e15, 1.0005, 1.9995, 0.0004,
    0.0006, 2.345, 8, 11, 80, 800, 0.4, 0.6, 0.9, 1.4, 1.6, 1.9,
  ]) {
    samples.add(value);
  }
  for (const value of [...samples]) samples.add(-value);
  return [...samples];
}

const SAMPLES = buildSamples();

describe("CLDR 复数规则表", () => {
  it("跑在 full-ICU 的 Node 上（判官本身得是真的）", () => {
    // small-icu 的 Node 只带 en，别的 locale 会退化成恒 `other` ⇒ 下面的对拍全是假绿。
    expect(new Intl.PluralRules("ru").select(2)).toBe("few");
    expect(new Intl.PluralRules("pt-PT").select(0)).toBe("other");
  });

  it("registry 每个 locale 都解析得到规则键", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(resolvePluralRuleKey(locale), `no plural rules for ${locale}`).toBeDefined();
    }
  });

  it.each(SUPPORTED_LOCALES)("%s 的两类规则逐样本等于 Intl.PluralRules", (locale) => {
    const ruleKey = resolvePluralRuleKey(locale);
    if (ruleKey === undefined) throw new Error(`no plural rules for ${locale}`);

    for (const type of TYPES) {
      const reference = new Intl.PluralRules(locale, { type });
      const mismatches = SAMPLES.filter(
        (value) => selectPluralCategory(ruleKey, value, type) !== reference.select(value),
      ).map((value) => ({
        value,
        ours: selectPluralCategory(ruleKey, value, type),
        icu: reference.select(value),
      }));
      expect(mismatches, `${locale} ${type}`).toEqual([]);
    }
  });

  it.each(SUPPORTED_LOCALES)("%s 的每个 CLDR 类别都被样本枚举到", (locale) => {
    const ruleKey = resolvePluralRuleKey(locale);
    if (ruleKey === undefined) throw new Error(`no plural rules for ${locale}`);

    for (const type of TYPES) {
      const produced = new Set<PluralCategory>(
        SAMPLES.map((value) => selectPluralCategory(ruleKey, value, type)),
      );
      // 与 ICU 自报的 pluralCategories 双向相等：少一类 = 规则写漏了一支；
      // 多一类 = 写出了 CLDR 里根本不存在的类别（文案永远命不中它）。
      expect([...produced].sort(), `${locale} ${type}`).toEqual(EXPECTED_CATEGORIES[locale][type]);
      expect(EXPECTED_CATEGORIES[locale][type], `${locale} ${type} 期望表与 ICU 不一致`).toEqual(
        [...new Intl.PluralRules(locale, { type }).resolvedOptions().pluralCategories].sort(),
      );
    }
  });

  it("非有限值一律 other（对齐规范）", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(selectPluralCategory("ru", value, "cardinal")).toBe("other");
      expect(new Intl.PluralRules("ru").select(value)).toBe("other");
    }
  });

  it("按 maximumFractionDigits = 3 取操作数，不是对原始 double 取", () => {
    // 1.0000001 格式化成 "1" ⇒ v = 0 ⇒ en 是 one。不做这一步格式化的实现会答 other。
    expect(selectPluralCategory("en", 1.0000001, "cardinal")).toBe("one");
    expect(new Intl.PluralRules("en").select(1.0000001)).toBe("one");
    // 1.100 的尾零不可见（minimumFractionDigits = 0）⇒ v = 1 而不是 3。
    expect(selectPluralCategory("en", 1.1, "cardinal")).toBe("other");
  });

  it("≥1e21 按整数处理（已知的三方分歧区，只钉住本实现自己的行为）", () => {
    // `Number#toString` 在这一档回退科学计数法，`i` 也超出 MAX_SAFE_INTEGER。
    // 复数计数不会走到这里；钉住是为了「改实现时有人看得见这条边界」。
    expect(selectPluralCategory("en", 1e21, "cardinal")).toBe("other");
    expect(selectPluralCategory("fr", 1e21, "cardinal")).toBe("many");
  });

  it("规则键解析：整条标签优先于语言子标签", () => {
    // 🔴 pt-PT 与 pt 是 CLDR 里两条不同的规则，回退到 pt 会静默选错（旧实装正是如此）。
    expect(resolvePluralRuleKey("pt-PT")).toBe("pt-PT");
    expect(resolvePluralRuleKey("pt-BR")).toBe("pt");
    expect(selectPluralCategory("pt-PT", 0, "cardinal")).toBe("other");
    expect(selectPluralCategory("pt", 0, "cardinal")).toBe("one");

    expect(resolvePluralRuleKey("zh-Hans-CN")).toBe("zh");
    expect(resolvePluralRuleKey("EN-us")).toBe("en");
    expect(resolvePluralRuleKey("he-IL")).toBeUndefined();
  });
});
