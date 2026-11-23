import type { Locale as DateFnsLocale } from "date-fns";
import {
  de,
  enUS,
  es,
  fr,
  id,
  it,
  ja,
  ko,
  ms,
  pt,
  ru,
  th,
  tr,
  vi,
  zhCN,
  zhTW,
} from "date-fns/locale";

import type { Locale } from "@sigla/i18n-locales";

// 受支持 locale → date-fns Locale。
//
// 键类型是 `Locale`（@sigla/i18n-locales 的字面量联合）而非 `string`：**registry 加一个语言、
// 这里不补，tsc 直接报错**——这是「加语言只改 registry 一处」在本文件的机器闸（ADR-0094）。
//
// date-fns 4 无 `fil`（菲律宾语）→ 显式回退 enUS。写成 `enUS` 而不是留空，是为了让上面那道
// 穷尽闸继续成立：留空等于把「没有对应 locale」和「忘了补」混成同一种状态。
const dateFnsLocaleMap: Record<Locale, DateFnsLocale> = {
  "en-US": enUS,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  "ko-KR": ko,
  "ja-JP": ja,
  "es-LA": es,
  "tr-TR": tr,
  "de-DE": de,
  "fr-FR": fr,
  "it-IT": it,
  "pt-PT": pt,
  "fil-PH": enUS,
  "th-TH": th,
  "vi-VN": vi,
  "ms-MY": ms,
  "id-ID": id,
  "ru-RU": ru,
};

export function getDateFnsLocale(lang?: string): DateFnsLocale {
  if (!lang) return enUS;
  return dateFnsLocaleMap[lang as Locale] ?? enUS;
}
