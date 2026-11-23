// 每个 target locale 一个规则模块，本文件只做聚合。加语言 = 建一个同名模块 + 在下表登记一行
// （ADR-0094 的「加删语言只改 packages/i18n-locales 一处」管的是**支持哪些 locale**；本表管的是
// 「该 locale 的译文按什么规则审」，两者由 `i18n-target-quality-fixtures.mjs` 的覆盖面探针对拍：
// 清单里出现新 locale 而这里没有规则模块，自检直接报红，不会让新 locale 静默裸奔）。
//
// ## 规则形状
//
// ```
// RULES = {
//   label,               // 失败消息里的语言名，例如 "German"
//   neverTranslate,      // 该 locale 不译的产品面词；**大小写不敏感**匹配（见下）
//   foreignScript,       // 可选，命中即判机翻残渣（异文字混入）
//   minimumLengthRatio,  // 可选，长句译文可见长度 / 源可见长度 的下限
//   forbiddenTerms,      // 见下
//   terminologyPairs,    // 见下
//   ambiguousCopy,       // [{ context, source, expected }]，一词多境的钉死值
// }
// ```
//
// `forbiddenTerms` 每项是**字符串**（子串匹配，用于逐字确定的机翻残渣）或对象：
//
// ```
// { pattern: /re/i, reason, whenSource?, unlessSource?, exceptSources?, onStripped? }
// ```
//
// `terminologyPairs` 每项恒为对象：
//
// ```
// { source: /re/i, reject: /re/i, reason, unlessSource?, exceptSources? }
// ```
//
// - `whenSource` / `unlessSource`：把规则收窄到某类源串。**禁词表是无条件子串匹配，一个词在
//   目标语言里往往同时是错译和正解**（`portefeuille` 之于 fr 的 wallet 与 portfolio 就是），
//   不收窄就只能在「漏报」与「误伤」之间二选一。
// - `exceptSources`：`{ 源串: 豁免理由 }`。豁免必须逐条写明理由，且**登记了却在 catalog 里
//   找不到的源串会被自检判红**——免得规则改严后旧豁免变成沉默的黑洞。
// - `onStripped`：对剥掉 ICU 占位符与富文本标签后的译文匹配（占位符里的英文标识符会污染
//   词形判据，例如 ms 的印尼语借词探测）。
//
// ## 为什么 `neverTranslate` 大小写不敏感
//
// 这些是**产品面词**（Spot / Perps / Long / Cross / Isolated），要求的是「别把它译掉」，
// 不是「别改大小写」——越南语 `Lệnh spot đang mở`、印尼语 `Order spot terbuka` 都保留了英文词，
// 句中小写是那两种语言的正常写法。品牌与代币名（`i18n-target-quality-rules.mjs` 的
// `GLOBAL_NEVER_TRANSLATE`）另有规范大小写，仍走大小写敏感匹配。
import { RULES as DE_DE } from "./i18n-target-quality-de-de-rules.mjs";
import { RULES as ES_LA } from "./i18n-target-quality-es-la-rules.mjs";
import { RULES as FIL_PH } from "./i18n-target-quality-fil-ph-rules.mjs";
import { RULES as FR_FR } from "./i18n-target-quality-fr-fr-rules.mjs";
import { RULES as ID_ID } from "./i18n-target-quality-id-id-rules.mjs";
import { RULES as IT_IT } from "./i18n-target-quality-it-it-rules.mjs";
import { RULES as JA_JP } from "./i18n-target-quality-ja-jp-rules.mjs";
import { RULES as KO_KR } from "./i18n-target-quality-ko-kr-rules.mjs";
import { RULES as MS_MY } from "./i18n-target-quality-ms-my-rules.mjs";
import { RULES as PT_PT } from "./i18n-target-quality-pt-pt-rules.mjs";
import { RULES as RU_RU } from "./i18n-target-quality-ru-ru-rules.mjs";
import { RULES as TH_TH } from "./i18n-target-quality-th-th-rules.mjs";
import { RULES as TR_TR } from "./i18n-target-quality-tr-tr-rules.mjs";
import { RULES as VI_VN } from "./i18n-target-quality-vi-vn-rules.mjs";
import { RULES as ZH_CN } from "./i18n-target-quality-zh-cn-rules.mjs";
import { RULES as ZH_TW } from "./i18n-target-quality-zh-tw-rules.mjs";

/** locale → 该 locale 的规则集。`en-US` 是源 catalog，没有目标语言术语规则（见 README）。 */
export const LOCALE_RULES = {
  "de-DE": DE_DE,
  "es-LA": ES_LA,
  "fil-PH": FIL_PH,
  "fr-FR": FR_FR,
  "id-ID": ID_ID,
  "it-IT": IT_IT,
  "ja-JP": JA_JP,
  "ko-KR": KO_KR,
  "ms-MY": MS_MY,
  "pt-PT": PT_PT,
  "ru-RU": RU_RU,
  "th-TH": TH_TH,
  "tr-TR": TR_TR,
  "vi-VN": VI_VN,
  "zh-CN": ZH_CN,
  "zh-TW": ZH_TW,
};
