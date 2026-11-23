// @sigla/i18n-locales —— 站点支持 locale 的**单一声明式真相源**（ADR-0094，部分 supersede ADR-0057）。
//
// 「支持哪些 locale」曾散在 4 处硬编码（两个 lingui.config、mobile i18n.ts 的 CATALOGS、
// mobile bootstrap.ts 的 plural locale-data）+ 3 份长度互不相等的派生清单，无任何闸。
// 现收敛到本文件一处，其余消费方三选一：① 直接派生；② 由 tsc `Record<Locale, …>` 强制穷尽；
// ③ 由单测断言与实有 catalog 双向相等。**加 / 删语言只改这里。**
//
// 本包刻意零依赖、框架无关、不 import 任何 i18n 运行时：它同时被两个壳的运行时与
// **构建期** lingui.config.ts 消费，任何运行时依赖都会把 CLI 拖进浏览器包的世界。

// 复数规则表住在 ./pluralRules.ts（ADR-0094「加删语言只改这里」的第二张表，ADR-0127）。
// 从包根转出去，消费方不必知道文件切分。
export {
  resolvePluralRuleKey,
  selectPluralCategory,
  type PluralCategory,
  type PluralRuleKey,
  type PluralType,
} from "./pluralRules";

/** 一个受支持 locale 的声明。 */
export type LocaleDescriptor = {
  /** BCP-47 标签。同时是 catalog 目录名与 URL 前缀（`/zh-CN/trade`）。 */
  readonly lang: string;
  /**
   * 该语言的**母语写法**（endonym），直接渲染进语言切换器。
   * **永不翻译**——翻译=bug：界面切成英文后用户就再也认不出自己的语言了。
   */
  readonly name: string;
};

/**
 * 站点支持的 locale 全集。**数组顺序 = 语言切换器展示顺序**（产品定义，非字典序）。
 *
 * ⚠️ 「支持」= 已登记且有 catalog 文件，**不等于**已有译文。当前只有 en-US（源）与
 * zh-CN 有实质翻译，其余为空 catalog、逐条回退源文本（英文）。译文覆盖率不是本文件的关切。
 */
export const LOCALES = [
  { lang: "en-US", name: "English" },
  { lang: "zh-CN", name: "简体中文" },
  { lang: "zh-TW", name: "繁體中文" },
  { lang: "ko-KR", name: "한국어" },
  { lang: "ja-JP", name: "日本語" },
  { lang: "es-LA", name: "Español" },
  { lang: "tr-TR", name: "Türkçe" },
  { lang: "de-DE", name: "Deutsch" },
  { lang: "fr-FR", name: "Français" },
  { lang: "it-IT", name: "Italiano" },
  { lang: "pt-PT", name: "Português" },
  { lang: "fil-PH", name: "Filipino" },
  { lang: "th-TH", name: "ไทย" },
  { lang: "vi-VN", name: "Tiếng Việt" },
  { lang: "ms-MY", name: "Bahasa Melayu" },
  { lang: "id-ID", name: "Bahasa Indonesia" },
  { lang: "ru-RU", name: "Русский" },
] as const satisfies readonly LocaleDescriptor[];

/** 受支持 locale 的字面量联合。用它做 `Record<Locale, …>` 即可让 tsc 强制穷尽。 */
export type Locale = (typeof LOCALES)[number]["lang"];

/** 受支持 locale 标签全集，顺序同 `LOCALES`。 */
export const SUPPORTED_LOCALES: readonly Locale[] = LOCALES.map((locale) => locale.lang);

/**
 * locale → 该语言的母语写法（endonym）。语言切换器按标签取名字用它，免得消费方各自
 * 在 `LOCALES` 上 `find` 一遍再处理「查不到」这个不可能发生的分支。
 * 唯一的断言留在这里，紧挨着它派生自的数据。
 */
export const LOCALE_NAMES = Object.fromEntries(
  LOCALES.map((locale) => [locale.lang, locale.name]),
) as Readonly<Record<Locale, string>>;

/**
 * 默认 / 源 locale（缺译回退目标；与 Lingui `sourceLocale` 对齐）。
 *
 * 刻意标注成**字面量类型**而非宽 `Locale`：它同时是 landing 的 canonical locale
 * （`/` 承载它，ADR-0105 决策 3），下面 `LANDING_READY_LOCALES` 必须含它这件事因此能被
 * tsc 而不是只被单测钉住。
 */
export const DEFAULT_LOCALE = "en-US" as const satisfies Locale;

/**
 * 已具备独立 landing 静态产物与发布质量的 locale。
 *
 * 这是显式发布清单，不得从 catalog 是否非空、Supported Locale 或产品级 release-ready 状态推断。
 */
export const LANDING_READY_LOCALES = [
  "en-US",
  // zh-CN：内容包与本地化 OG 图经流利中文审核者实名签字后加入（SIGLA-356 → SIGLA-357）。
  "zh-CN",
] as const satisfies readonly Locale[];

/** Landing-ready locale 的字面量联合。 */
export type LandingReadyLocale = (typeof LANDING_READY_LOCALES)[number];

/** 运行时判定任意字符串是否为受支持 locale（路由前缀校验等）。 */
export function isSupportedLocale(value: string | undefined): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** 运行时判定任意字符串是否具备可发布的 landing。 */
export function isLandingReadyLocale(value: string | undefined): value is LandingReadyLocale {
  return typeof value === "string" && (LANDING_READY_LOCALES as readonly string[]).includes(value);
}

/**
 * 运行时判定某个单段 locale root 是否该**返回自己的 landing 产物**。
 *
 * 与 `isLandingReadyLocale` 差在默认 locale：`/en-US` 不返回产物而是 308 回 `/`
 * （`apps/web/worker.ts` 那边把这条分叉写成显式的 308 / ASSETS 两支）。
 * 客户端 `/{locale}` 路由与根壳的 landing 逃生口共用本判据，不各写一遍。
 */
export function servesOwnLanding(value: string | undefined): value is LandingReadyLocale {
  return isLandingReadyLocale(value) && value !== DEFAULT_LOCALE;
}

/** TradingView Advanced Charts 官方支持的 locale 值。 */
export type TradingViewLocale =
  | "zh_TW"
  | "zh"
  | "en"
  | "fr"
  | "de"
  | "id_ID"
  | "it"
  | "ja"
  | "ko"
  | "ms_MY"
  | "pt"
  | "ru"
  | "es"
  | "th"
  | "tr"
  | "vi";

const TRADING_VIEW_LOCALES: Readonly<Record<Locale, TradingViewLocale>> = {
  "en-US": "en",
  "zh-CN": "zh",
  "zh-TW": "zh_TW",
  "ko-KR": "ko",
  "ja-JP": "ja",
  "es-LA": "es",
  "tr-TR": "tr",
  "de-DE": "de",
  "fr-FR": "fr",
  "it-IT": "it",
  "pt-PT": "pt",
  "fil-PH": "en",
  "th-TH": "th",
  "vi-VN": "vi",
  "ms-MY": "ms_MY",
  "id-ID": "id_ID",
  "ru-RU": "ru",
};

/** Sigla locale → TradingView locale；TradingView 不支持 Filipino，明确回退英语。 */
export function toTradingViewLocale(locale: string): TradingViewLocale {
  return isSupportedLocale(locale) ? TRADING_VIEW_LOCALES[locale] : "en";
}
