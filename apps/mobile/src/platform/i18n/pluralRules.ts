// `Intl.PluralRules` 的最小实现 —— 装进全局，供 Lingui 运行时使用（ADR-0127）。
//
// 为什么必须进全局：Lingui 不给注入点，`@lingui/core/dist/index.mjs:79,82` 里写死
// `new Intl.PluralRules(_locales, { type })`，`plural` / `selectordinal` 两个 formatter 都走它。
// 而 Hermes（RN 0.86.3）的 `Intl` 只有 Collator / DateTimeFormat / NumberFormat /
// getCanonicalLocales 四项（SIGLA-638 引擎实证 + SIGLA-655 iOS 运行时探针）⇒ 不塞就抛。
//
// 为什么不用 `@formatjs/intl-pluralrules`：它把 `intl-locale` / `intl-getcanonicallocales` /
// `intl-localematcher` / `bigdecimal` 整条链拖进 bundle，Atlas 实测 23 模块 / 539.1 KiB；
// 而规则本体是 `@sigla/i18n-locales` 里那张静态表。附带收益是它的 `GetOperands` 有 bug
// （`index.js:800` 把小数点算进 `fv` ⇒ 传给规则函数的串形如 `"1.0.5"`），小数入参在
// es / fil 上选错类别——详见 docs/spikes/mobile-rn-libs/plural-rules-FINDINGS.md §4。
//
// 🔴 **刻意只实现 Lingui 真正调用的那两件事**：构造 + `select()`。`selectRange` /
// `resolvedOptions` / `supportedLocalesOf` 一律不提供——本仓 iOS bundle 里除 Lingui 外
// 零消费方（Atlas 模块源码全文扫描实证）。将来真有人调，拿到的是 `TypeError: not a function`
// 这种**当场响**的失败，而不是一个悄悄回答错类别的假 polyfill。

import {
  resolvePluralRuleKey,
  selectPluralCategory,
  type PluralCategory,
  type PluralRuleKey,
  type PluralType,
} from "@sigla/i18n-locales";

class MinimalPluralRules {
  private readonly ruleKey: PluralRuleKey;
  private readonly type: PluralType;

  constructor(locales?: string | readonly string[], options?: { type?: PluralType }) {
    const requested =
      locales === undefined ? [] : typeof locales === "string" ? [locales] : locales;
    const ruleKey = requested
      .map(resolvePluralRuleKey)
      .find((candidate) => candidate !== undefined);
    if (ruleKey === undefined) {
      // 与原 @formatjs polyfill 缺 locale-data 时同口径：抛，不静默回退到英语复数规则。
      // Lingui 走不到这里——它的 normalizeLocales 恒在尾部补 `"en"`（index.mjs:8-11）。
      throw new RangeError(
        `No plural rules for locale(s): ${requested.join(", ") || "<none>"}. ` +
          `Supported plural rule keys come from @sigla/i18n-locales (ADR-0094).`,
      );
    }
    this.ruleKey = ruleKey;
    this.type = options?.type ?? "cardinal";
  }

  select(value: number): PluralCategory {
    return selectPluralCategory(this.ruleKey, value, this.type);
  }
}

/**
 * 把最小实现装进 `globalThis.Intl`。必须先于任何 Lingui 取文案的调用求值（`bootstrap.ts` 第一句）。
 *
 * **无条件覆盖**（对齐被它替掉的 `@formatjs 的 polyfill-force` 语义）：不看引擎是否自带，
 * iOS / Android 两端行为因此恒等；哪天 Hermes 补上原生 `Intl.PluralRules`，本仓的复数结论
 * 也不会随引擎版本漂移。
 */
export function installPluralRules(): void {
  Object.defineProperty(Intl, "PluralRules", {
    value: MinimalPluralRules,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}
