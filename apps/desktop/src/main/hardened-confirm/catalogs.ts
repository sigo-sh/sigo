import type { Messages } from "@lingui/core";

import type { Locale } from "@sigla/i18n-locales";

import { messages as deDE } from "./locales/de-DE/messages";
import { messages as enUS } from "./locales/en-US/messages";
import { messages as esLA } from "./locales/es-LA/messages";
import { messages as filPH } from "./locales/fil-PH/messages";
import { messages as frFR } from "./locales/fr-FR/messages";
import { messages as idID } from "./locales/id-ID/messages";
import { messages as itIT } from "./locales/it-IT/messages";
import { messages as jaJP } from "./locales/ja-JP/messages";
import { messages as koKR } from "./locales/ko-KR/messages";
import { messages as msMY } from "./locales/ms-MY/messages";
import { messages as ptPT } from "./locales/pt-PT/messages";
import { messages as ruRU } from "./locales/ru-RU/messages";
import { messages as thTH } from "./locales/th-TH/messages";
import { messages as trTR } from "./locales/tr-TR/messages";
import { messages as viVN } from "./locales/vi-VN/messages";
import { messages as zhCN } from "./locales/zh-CN/messages";
import { messages as zhTW } from "./locales/zh-TW/messages";

/** 全量静态导入：main 全量内联进 bundle，确认窗弹出时不能再等异步加载。 */
export const catalogs: Record<Locale, Messages> = {
  "en-US": enUS,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  "ja-JP": jaJP,
  "ko-KR": koKR,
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
