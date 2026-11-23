// Lingui i18n 实例（mobile 壳）——对称 apps/web/src/platform/i18n/lingui.ts，是 mobile 全应用唯一文案链路。
// mobile 是平台壳（ADR-0012 per-context catalog）：自持壳 catalog，只 load 自身 src 文案；
// 现状仅消费 @sigla/perps 的 headless `.` 门（无 perps UI 文本渲染）→ 不 merge perps catalog。
// .po 由 metro 经 @lingui/metro-transformer 运行时编译为 { messages }（见 metro.config.js）。
// 当前全量静态 import 各 locale；按 locale lazy-load 是后续优化（与 web 同口径，ADR-0020 决策4）。
import { i18n, type Messages } from "@lingui/core";

import { DEFAULT_LOCALE, isSupportedLocale, type Locale } from "@sigla/i18n-locales";

import { messages as deDE } from "./locales/de-DE/messages.po";
import { messages as enUS } from "./locales/en-US/messages.po";
import { messages as esLA } from "./locales/es-LA/messages.po";
import { messages as filPH } from "./locales/fil-PH/messages.po";
import { messages as frFR } from "./locales/fr-FR/messages.po";
import { messages as idID } from "./locales/id-ID/messages.po";
import { messages as itIT } from "./locales/it-IT/messages.po";
import { messages as jaJP } from "./locales/ja-JP/messages.po";
import { messages as koKR } from "./locales/ko-KR/messages.po";
import { messages as msMY } from "./locales/ms-MY/messages.po";
import { messages as ptPT } from "./locales/pt-PT/messages.po";
import { messages as ruRU } from "./locales/ru-RU/messages.po";
import { messages as thTH } from "./locales/th-TH/messages.po";
import { messages as trTR } from "./locales/tr-TR/messages.po";
import { messages as viVN } from "./locales/vi-VN/messages.po";
import { messages as zhCN } from "./locales/zh-CN/messages.po";
import { messages as zhTW } from "./locales/zh-TW/messages.po";

// 键类型 `Locale`（@sigla/i18n-locales 字面量联合）而非 string：registry 加一个语言、这里不补
// 静态 import，tsc 直接报错——本文件曾是「支持哪些 locale」的第 3 处硬编码副本（ADR-0094）。
// metro transformer 要求静态 import，故无法从 registry 派生，只能靠这道穷尽闸。
const CATALOGS: Record<Locale, Messages> = {
  "en-US": enUS,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  "ko-KR": koKR,
  "ja-JP": jaJP,
  "es-LA": esLA,
  "tr-TR": trTR,
  "de-DE": deDE,
  "fr-FR": frFR,
  "it-IT": itIT,
  "pt-PT": ptPT,
  "fil-PH": filPH,
  "th-TH": thTH,
  "vi-VN": viVN,
  "ms-MY": msMY,
  "id-ID": idID,
  "ru-RU": ruRU,
};

i18n.load(CATALOGS);
// 默认源 locale。mobile 暂无语言切换/locale store（本次只搭基建）；接 locale store 时改调
// activateMobileLocale 即可（Intl.PluralRules 各语言 locale-data 已在 bootstrap.ts 预置）。
i18n.activate(DEFAULT_LOCALE);

/** 切换 mobile 当前 locale；未受支持的 locale 回退源 locale。 */
export function activateMobileLocale(locale: string): void {
  i18n.activate(isSupportedLocale(locale) ? locale : DEFAULT_LOCALE);
}

export { i18n };
