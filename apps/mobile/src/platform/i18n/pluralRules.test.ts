import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { PluralRules as FormatJsPluralRules } from "@formatjs/intl-pluralrules";
import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import {
  resolvePluralRuleKey,
  selectPluralCategory,
  SUPPORTED_LOCALES,
  type PluralType,
} from "@sigla/i18n-locales";

import { installPluralRules } from "./pluralRules";

// 自带 `Intl.PluralRules` 最小实现的壳侧闸（ADR-0127，替掉 ADR-0094 决策 4 那条「静态读 bootstrap.ts
// 源码数 locale-data import」的闸——locale-data 已不复存在，改成直接验行为）。
//
// 四件事：① `bootstrap.ts` 真的把 shim 装上了（接线只有源码看得见）；② 装进全局之后 Lingui 的
// 复数链路真的通；③ registry 每个 locale 都构造得出、不抛；④ 与 `@formatjs/intl-pluralrules`
// 逐样本对拍（它现在只是 devDependency 的**判官**，不再进 bundle）。
//
// ⚠️ 本文件跑在 full-ICU 的 Node 上，**不是** Hermes——它证的是「实现正确」，不是「RN 上能跑」。
// RN 侧证据见 docs/spikes/mobile-rn-libs/plural-rules-FINDINGS.md §7 的模拟器实测。

const TYPES: readonly PluralType[] = ["cardinal", "ordinal"];

/** 对拍样本：整数 + 一到四位小数 + 百万倍数，覆盖 16 种语言各自分叉的地方。 */
const SAMPLES: readonly number[] = [
  ...Array.from({ length: 130 }, (_, index) => index),
  ...Array.from({ length: 41 }, (_, index) => index / 10),
  ...Array.from({ length: 41 }, (_, index) => index / 100),
  0.0005,
  1.0005,
  1.9995,
  2.345,
  800,
  1_000_000,
  2_000_000,
  1_000_001,
];

/**
 * registry 派生的规则键全集。
 *
 * 🔒 **不许在这里手写第二份语言清单**（ADR-0094）：判官的 locale-data 必须与 registry 同步，
 * 否则加一个语言时判官悄悄缺一份数据，而测试照样全绿。
 */
const RULE_KEYS: readonly string[] = [
  ...new Set(
    SUPPORTED_LOCALES.map((locale) => {
      const ruleKey = resolvePluralRuleKey(locale);
      if (ruleKey === undefined) throw new Error(`no plural rules for ${locale}`);
      return ruleKey;
    }),
  ),
];

/** 未被全局覆盖污染的原生实现，用作「@formatjs 与我们不一致时，谁对」的裁判。 */
const nativePluralRules = Intl.PluralRules;

beforeAll(async () => {
  // locale-data 文件按全局 `Intl.PluralRules.__addLocaleData` 是否存在分两条路走；Node 的原生实现
  // 没有这个静态方法 ⇒ 数据落到 `globalThis.__FORMATJS_PLURALRULES_DATA__`，这里手动喂给那个类。
  // 好处是**不碰全局**：原生实现留着当裁判，我们自己的实现装全局，三方互不干扰。
  for (const ruleKey of RULE_KEYS) {
    await import(`@formatjs/intl-pluralrules/locale-data/${ruleKey}.js`);
  }
  const pending = (globalThis as { __FORMATJS_PLURALRULES_DATA__?: unknown[] })
    .__FORMATJS_PLURALRULES_DATA__;
  FormatJsPluralRules.__addLocaleData(
    ...(pending as Parameters<typeof FormatJsPluralRules.__addLocaleData>),
  );

  installPluralRules();
});

describe("installPluralRules", () => {
  it("bootstrap.ts 真的调了它（接线闸，tsc 与本文件的行为断言都看不见这一条）", () => {
    // 旧闸靠静态读 bootstrap.ts 数 locale-data import；那些 import 没了，但「壳有没有把 shim 装上」
    // 这件事仍然只有源码看得见——下面所有行为断言都是自己调 installPluralRules() 得出的，
    // 删掉 bootstrap 里那一句，它们照样全绿，而 RN 上第一次取复数文案就抛。
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../../bootstrap.ts"),
      "utf8",
    );
    expect(source).toMatch(
      /^import \{ installPluralRules \} from "\.\/platform\/i18n\/pluralRules";$/m,
    );
    expect(source).toMatch(/^installPluralRules\(\);$/m);
  });

  it("把最小实现装进全局，Lingui 的复数链路走得通", () => {
    expect(Intl.PluralRules).not.toBe(nativePluralRules);
    expect(new Intl.PluralRules("ru-RU").select(2)).toBe("few");

    // 端到端：Lingui 自己 `new Intl.PluralRules` 选类别（@lingui/core/dist/index.mjs:79,82）。
    // ⚠️ id 刻意走变量而不是字面量——`i18n._("literal")` 会被 `lingui extract` 抽进 17 份 .po，
    // 让 `pnpm i18n:check` 红在一条测试专用的假文案上。
    const messageId = "plural-probe";
    i18n.load("ru-RU", {
      [messageId]: "{count, plural, one {# файл} few {# файла} many {# файлов} other {# файла}}",
    });
    i18n.activate("ru-RU");
    expect(i18n._(messageId, { count: 1 })).toBe("1 файл");
    expect(i18n._(messageId, { count: 3 })).toBe("3 файла");
    expect(i18n._(messageId, { count: 7 })).toBe("7 файлов");
  });

  it("registry 每个受支持 locale 都构造得出（漏一个 = 运行时抛，不是降级）", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const type of TYPES) {
        expect(() => new Intl.PluralRules(locale, { type }).select(1), locale).not.toThrow();
      }
    }
  });

  it("没有规则的 locale 当场抛 RangeError，不静默回退英语", () => {
    expect(() => new Intl.PluralRules("he-IL")).toThrow(RangeError);
    // Lingui 传进来的永远是数组且尾部有 "en"（normalizeLocales），故实际走不到上面那支。
    expect(new Intl.PluralRules(["he-IL", "en"]).select(1)).toBe("one");
  });
});

describe("与 @formatjs/intl-pluralrules 对拍", () => {
  it.each(SUPPORTED_LOCALES)("%s 的分歧处都是 @formatjs 错、我们与 ICU 一致", (locale) => {
    const ruleKey = resolvePluralRuleKey(locale);
    if (ruleKey === undefined) throw new Error(`no plural rules for ${locale}`);

    for (const type of TYPES) {
      const formatJs = new FormatJsPluralRules(locale, { type });
      const native = new nativePluralRules(locale, { type });

      for (const value of SAMPLES) {
        const ours = selectPluralCategory(ruleKey, value, type);
        if (ours === formatJs.select(value)) continue;
        // 不一致时不直接判负——@formatjs 自己就有 bug（见下一条）。判据是「谁等于 ICU」。
        expect(ours, `${locale} ${type} ${value}`).toBe(native.select(value));
      }
    }
  });

  it("钉住 @formatjs 的两处已知错（升版本后若消失，这里会红，届时重新对账）", async () => {
    // ① GetOperands 把小数点算进 fv（index.js:800）⇒ 规则函数收到 "1.0.5" 这种串。
    expect(new FormatJsPluralRules("es").select(1.5)).toBe("one");
    expect(new nativePluralRules("es").select(1.5)).toBe("other");
    expect(selectPluralCategory("es", 1.5, "cardinal")).toBe("other");

    // ② 旧实装只预置了 locale-data/pt.js ⇒ pt-PT 回退到 pt 的规则（CLDR 里两者不同）。
    // 判官的数据是从 registry 派生的（只有 pt-PT），要复现旧行为得单独把 pt 那份喂进来。
    await import("@formatjs/intl-pluralrules/locale-data/pt.js");
    FormatJsPluralRules.__addLocaleData(
      ...((globalThis as { __FORMATJS_PLURALRULES_DATA__?: unknown[] })
        .__FORMATJS_PLURALRULES_DATA__ as Parameters<typeof FormatJsPluralRules.__addLocaleData>),
    );
    expect(new FormatJsPluralRules("pt").select(0)).toBe("one");
    expect(new nativePluralRules("pt-PT").select(0)).toBe("other");
    expect(selectPluralCategory("pt-PT", 0, "cardinal")).toBe("other");
  });
});
