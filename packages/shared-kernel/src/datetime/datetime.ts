/**
 * 日期时间展示格式化的**单一门面**（SIGLA-656，裁决出处 SIGLA-644 §4）。
 *
 * 同一语义此前有三份实现（perps `formatTradeTimestamp` 的双档、portfolio 的固定档手拼、
 * mobile Vault 详情自建 formatter），口径互相漂移。现收敛到这里一处：
 * - `formatDateTime`：日期到日 + 时间到秒，交易 / 历史 / 活动的时间列共用。
 * - `formatDate`：只到日（`dateStyle: "medium"`），Vault inception 之类的纯日期。
 * - `formatChartDate`：短月日，可选时分，图表时间轴与读数共用。
 * - `formatClockTime`：只有时分，「今天几点」这类不需要日期的预告（Bot Routine 提议卡）。
 *
 * 口径恒 **locale 感知 + 公历 + 24 小时制**，一律**设备本地时区**（不传 `timeZone`）。
 * 固定档（`DD/MM/YYYY - HH:MM:SS` 手拼）已退役：同一笔订单在两壳、17 个 locale 下只有一种口径。
 */

/**
 * 把公历（+ 需要时 24 小时制）钉进 **locale 串本身**，而不是走 `Intl.DateTimeFormatOptions`。
 *
 * 🔴 **不要改回 `{ calendar: "gregory" }` 选项**：iOS Hermes（Apple 的 Intl 实现）对 `"gregory"`
 * 这一个值**静默失效**——照样回落 locale 默认历法，连 `resolvedOptions().calendar` 都回显入参
 * （`th-TH` ⇒ 佛历 2569）。其它历法值（`"japanese"` / `"buddhist"`）走选项是正常的，所以症状
 * 只在需要「压回公历」时出现。Node/V8 两种写法都对 ⇒ 单测抓不到，只有 simulator 上的 CDP eval
 * 能证（实测账见 SIGLA-645 / SIGLA-656）。
 *
 * `hc-h23` 走扩展则是**一致性选择**而非绕坑：SIGLA-656 在 Hermes 上实测 `hourCycle: "h23"`
 * 选项**生效**（`en-US` ⇒ `23:30:30`），但两个 keyword 分走两套机制会让「可观测事实」裂成两处，
 * 单测得锚两遍；统一钉进 locale 串则一个断言锁住全部。
 *
 * 入参恒取自 `@sigla/i18n-locales` 的 17 个常量，都不带 `-u-` 扩展——下面切掉扩展段只是防呆。
 * 真出现扩展时宁可丢掉 `nu-thai` 这类无关 keyword 重拼：拼接保原样会产出
 * `xx-YY-u-ca-gregory-u-ca-gregory` 这种非法串，而保留已有的 `ca-buddhist` / `hc-h12` 会让佛历或
 * 12 小时制压过本门面的口径——那就是本门面要消灭的症状本身。重拼则恒公历、恒合法、且幂等。
 */
function pinKeywords(locale: string, keywords: string): string {
  const [tag] = locale.split(/-u-/i);
  return `${tag ?? locale}-u-${keywords}`;
}

/** 时间档字段集：日期到日、时间到秒。 */
const DATE_TIME_PARTS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
};

/** 日期档字段集。 */
const DATE_PARTS: Intl.DateTimeFormatOptions = { dateStyle: "medium" };

/** 图表短日期与短时间档。 */
const CHART_DATE_PARTS: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
const CHART_DATE_TIME_PARTS: Intl.DateTimeFormatOptions = {
  ...CHART_DATE_PARTS,
  hour: "2-digit",
  minute: "2-digit",
};

/** 时分档。 */
const CLOCK_TIME_PARTS: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

// `Intl.DateTimeFormat` 构造是本文件最贵的一步，而列表每行每帧都会调用 → 缓存实例。
// 键带时区：`Intl.DateTimeFormat` 在**构造时**就把系统时区固化进实例，缓存键不带它的话，用户改了
// 设备时区（或跨时区飞行）之后整个进程都还在按旧时区渲染。
// 同一 locale keyword 下还有不同字段档，键也带字段集，避免短档与日期/秒档互相顶包。
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(
  localeWithKeywords: string,
  parts: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${localeWithKeywords}@${Intl.DateTimeFormat().resolvedOptions().timeZone}:${JSON.stringify(parts)}`;
  const cached = formatters.get(key);
  if (cached !== undefined) return cached;
  const created = new Intl.DateTimeFormat(localeWithKeywords, parts);
  formatters.set(key, created);
  return created;
}

/** 时间戳（ms）→ 该 locale 的「日期到日 + 时间到秒」，公历 + 24 小时制，设备本地时区。 */
export function formatDateTime(ms: number, locale: string): string {
  return formatter(pinKeywords(locale, "ca-gregory-hc-h23"), DATE_TIME_PARTS).format(new Date(ms));
}

/** 时间戳（ms）→ 该 locale 的中长度日期串（无时分秒），公历，设备本地时区。 */
export function formatDate(ms: number, locale: string): string {
  return formatter(pinKeywords(locale, "ca-gregory"), DATE_PARTS).format(new Date(ms));
}

/** 时间戳（ms）→ 短月日，可选 24 小时时分，公历，设备本地时区。 */
export function formatChartDate(
  ms: number,
  locale: string,
  { withTime }: { readonly withTime: boolean },
): string {
  return formatter(
    pinKeywords(locale, withTime ? "ca-gregory-hc-h23" : "ca-gregory"),
    withTime ? CHART_DATE_TIME_PARTS : CHART_DATE_PARTS,
  ).format(new Date(ms));
}

/** 时间戳（ms）→ 该 locale 的 24 小时制时分（无日期、无秒），设备本地时区。 */
export function formatClockTime(ms: number, locale: string): string {
  return formatter(pinKeywords(locale, "ca-gregory-hc-h23"), CLOCK_TIME_PARTS).format(new Date(ms));
}
