/**
 * seriesWindows — 同一 Rolling series 里**兄弟 Window instance 的推导**（PRD D7/D7a/D7b，ADR-0065）。
 *
 * 本模块的全部存在理由是一条决策：**兄弟窗的 slug 由 Anchor 算出来，不靠任何未文档化的发现型端点**
 * （官网那两条 `/api/series/events` / `/api/past-results` 都不在 docs.polymarket.com；gamma 的
 * `series_id` 参也不在 OpenAPI 参数表里）。算出来 ⇒ 一发已文档化的 `?slug=` 数组参就能取回，
 * 且 Zombie window 自动消失（我们按确切时间点要窗口，不是要「所有 `closed=false` 的」）。
 *
 * 🔴 **后缀分三种形态、不是一条算术**（票 01 实测，findings/02）：
 *
 * | 族 | cadence | 形态 | 后缀指向 |
 * |---|---|---|---|
 * | epoch | `5M`/`15M`/`4h` | `<ticker>-updown-<cadence>-<epoch秒>` | 窗口**起点** |
 * | ET 日期串 | `1H` | `<全名>-up-or-down-<月>-<日>[-<年>]-<时>am\|pm-et` | 窗口**起点**（ET 小时） |
 * | ET 日期串 | `daily` | `<全名>-up-or-down-on-<月>-<日>[-<年>]` | 窗口**终点**（ET 日期，与另两族相反） |
 *
 * 三条实测出来的硬约束，改这里之前先读一遍：
 * 1. **时区必须是 `America/New_York` 且含 DST**，不是固定 UTC−4（daily 的窗口边界恒为 ET 12:00pm
 *    ⇒ 冬 17:00Z / 夏 16:00Z）。∴ **daily 的兄弟窗按 ET 日历日 ± k 推，全程不做 24h 乘法**（D4）。
 * 2. **前缀一律从 Anchor 的 slug 剥**（币名写法两族不同：`btc` vs `bitcoin`，而 `bnb`/`hype` 两族同名）
 *    ——绝不硬编码「币 × cadence → slug」对照表。
 * 3. **年代边界不特判**（D7b）：1H/daily 的日期文法在 2026-03 中旬改过一次（旧代不带年份）。形态只从
 *    Anchor 沿用，落在文法变更另一侧的兄弟窗查不到 ⇒ 那一格不渲染（D8b），**不猜、不补**。
 *    这是本案唯一会静默降级的地方 ⇒ 配 live 契约测试当哨兵（`seriesWindowsContract.live.test.ts`）。
 *
 * 纯函数、React-free（domain 铁律）。判官 = docs.polymarket.com + 票 01 实测。
 */
import { CADENCE_DURATION_MS } from "../calculators/market/underlyingSeries";
import { isCryptoCadence, type CryptoCadence } from "./cryptoTaxonomy";

/** ET 挂钟（Polymarket 的 slug 文法全按这个时区写，含 DST）。 */
const ET_TIME_ZONE = "America/New_York";
/** slug 里的月份写法 = 英文全名小写（实测与 `Intl` 的 `en-US` long 月名逐字一致）。 */
const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
] as const;
/** 一个 ET 日历日在**日历数轴**上的跨度（这条数轴无时区、无 DST，只用来做日历加减）。 */
const CALENDAR_DAY_MS = 24 * 3_600_000;
const HOUR_MS = 3_600_000;
const SECOND_MS = 1_000;
/** daily 窗口边界的 ET 挂钟时刻（恒 12:00pm，冬 17:00Z / 夏 16:00Z）。 */
const DAILY_BOUNDARY_ET_HOUR = 12;

/**
 * slug 长度上限。真实 slug 最长的一族是 1H 全名带年份（~40 字符），120 留了 3× 余量；超长输入
 * 直接判非法，别让它进正则回溯、更别进上游 query。
 *
 * module-private：**长度这一刀由 `parseWindowSlug` 自己切**（服务端的白名单就是「能不能解析」，
 * 不该在路由里再抄一遍同一个阈值——抄本与正本一分叉就有一边先漂）。
 */
const MAX_WINDOW_SLUG_LENGTH = 120;

/** 有 Instance strip 的五档（= 有窗口长度定义的档；weekly+ 无窗口语义，PRD D4）。 */
export type SeriesWindowCadence = CryptoCadence;

/** 该 cadence 是否在 Instance strip 的射程内（枚举 + 有窗口长度定义，B4 第一道守卫）。 */
export function isSeriesWindowCadence(value: string): value is SeriesWindowCadence {
  return isCryptoCadence(value) && CADENCE_DURATION_MS[value] !== undefined;
}

/** slug 后缀的三种形态 × 两种年代（`*-legacy` = 2026-03 中旬之前那一代，不带年份）。 */
export type WindowSlugForm =
  "epoch" | "et-date-hour" | "et-date-hour-legacy" | "et-date" | "et-date-legacy";

/**
 * 从 Anchor 的 slug 解出来的**窗口坐标**：前缀 + 形态 + 窗口两端。
 *
 * `startMs`/`endMs` 是**真实 UTC 时刻**（daily 那两端按 ET 12:00pm 算，故 DST 那两天相差 23h/25h
 * 而非 24h）——兄弟窗编码不从它们做时间乘法，见 `windowSlugAt`。
 */
export interface WindowSlugAnchor {
  readonly cadence: SeriesWindowCadence;
  /** slug 去掉后缀剩下的那一段（含尾随 `-`）。**从 Anchor 剥，不合成。** */
  readonly prefix: string;
  readonly form: WindowSlugForm;
  readonly startMs: number;
  readonly endMs: number;
}

/** 胜负方向；`null` = 尚未结算或读不出（**不瞎猜**）。 */
export type WindowOutcome = "up" | "down" | null;

/** 一个 Window instance 的线格式（B5 四字段，端点与壳共用同一形状）。 */
export interface WindowInstance {
  readonly slug: string;
  /** 窗口终点（ms）——**chip 标签的唯一来源**（D2：绝不从 slug 后缀反推，三族指向不同）。 */
  readonly endMs: number;
  /** 链上结算结果；未结算 / 形状异常 → `null`（中性渲染，US 8）。 */
  readonly outcome: WindowOutcome;
  readonly closed: boolean;
}

/** 端点一次取回的兄弟窗深度（B10：`Past▾` 到 −12、`More▾` 到 +12 ⇒ 25 个，gamma 上限 100）。 */
export const WINDOW_SIBLING_RANGE = 12;
/** chip 段切片：原点前 2 格 + 原点 + 原点后 1 格 ⇒ **原点恒居第 3 格**。 */
const CHIPS_BEFORE_ORIGIN = 2;
const CHIPS_AFTER_ORIGIN = 1;
/**
 * pill 段切片：原点前第 6 格到第 3 格 ⇒ **紧邻 chip 段之前、与它不相交**。
 *
 * 🔴 最新那格由 `CHIPS_BEFORE_ORIGIN` **推导**，不写字面量 `3`：不相交是本轮要订正的头号 bug，
 * 让它取决于两个各写各的常量，等于把它交给下一个改 chip 格数的人的记性。
 */
const PILLS_OLDEST_OFFSET = 6;
const PILLS_NEWEST_OFFSET = CHIPS_BEFORE_ORIGIN + 1;

// ─────────────────────────────── ET 挂钟原语 ───────────────────────────────

const ET_FIELDS_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: ET_TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

interface EtFields {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

/** 某个 UTC 时刻在 ET 的挂钟字段。 */
function etFields(ms: number): EtFields {
  const parts = Object.fromEntries(
    ET_FIELDS_FORMAT.formatToParts(ms).map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts["year"]),
    month: Number(parts["month"]),
    day: Number(parts["day"]),
    hour: Number(parts["hour"]),
    minute: Number(parts["minute"]),
    second: Number(parts["second"]),
  };
}

/** 该时刻 ET 落后 UTC 多少（EST 5h / EDT 4h）。 */
function etOffsetMs(ms: number): number {
  const f = etFields(ms);
  return ms - Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute, f.second);
}

/**
 * ET 挂钟 → UTC 时刻。两遍：先按「猜一个偏移」落一次，再用落点处的真实偏移校正
 * （DST 切换那一小时里第一遍会偏，第二遍归位）。
 */
function etWallClockToUtc(year: number, month: number, day: number, hour: number): number {
  const naive = Date.UTC(year, month - 1, day, hour);
  const firstPass = naive + etOffsetMs(naive);
  return naive + etOffsetMs(firstPass);
}

/** ET 日历日 → 日历数轴 ms（**无时区**，只为做「± k 天」的整数日历加减）。 */
function calendarAxis(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day);
}

/** 日历数轴 ms → 年月日（与 `calendarAxis` 互逆）。 */
function calendarFields(axisMs: number): { year: number; month: number; day: number } {
  const d = new Date(axisMs);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** 该年月日是不是真实存在的日历日（挡 `july-32` / `february-30`）。 */
function isRealCalendarDate(year: number, month: number, day: number): boolean {
  const d = new Date(calendarAxis(year, month, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month && d.getUTCDate() === day;
}

/**
 * 时刻向下取整到 `gridMs` 网格。**取模而非 `Math.floor` 后再乘回去**——epoch 毫秒是整数，
 * 取模是精确的整数运算，也不必去碰那条「取整走 BigNumber」的金融算术闸（这里量的是时间不是钱；
 * 同 `gammaQuery.cacheAlignedIso` 的处置）。
 */
function floorToGrid(ms: number, gridMs: number): number {
  return ms - (ms % gridMs);
}

// ─────────────────────────────── 编码 ───────────────────────────────

/** `<prefix><epoch秒>`（`startMs` 恒是整秒 ⇒ 直接整除，不做四舍五入）。 */
function encodeEpoch(prefix: string, startMs: number): string {
  return `${prefix}${startMs / SECOND_MS}`;
}

/** `<prefix><月>-<日>[-<年>]-<时>am|pm-et`（1H：写窗口**起点**的 ET 挂钟小时）。 */
function encodeEtHour(prefix: string, startMs: number, withYear: boolean): string {
  const f = etFields(startMs);
  const hour12 = f.hour % 12 === 0 ? 12 : f.hour % 12;
  const meridiem = f.hour < 12 ? "am" : "pm";
  const date = withYear
    ? `${MONTH_NAMES[f.month - 1]}-${f.day}-${f.year}`
    : `${MONTH_NAMES[f.month - 1]}-${f.day}`;
  return `${prefix}${date}-${hour12}${meridiem}-et`;
}

/** `<prefix><月>-<日>[-<年>]`（daily：写窗口**终点**那个 ET 日历日）。 */
function encodeEtDay(prefix: string, endDayAxisMs: number, withYear: boolean): string {
  const { year, month, day } = calendarFields(endDayAxisMs);
  return withYear
    ? `${prefix}${MONTH_NAMES[month - 1]}-${day}-${year}`
    : `${prefix}${MONTH_NAMES[month - 1]}-${day}`;
}

// ─────────────────────────────── 解码 ───────────────────────────────

const MONTH_PATTERN = MONTH_NAMES.join("|");
/** epoch 族：`…-updown-<cadence>-<9~10 位 epoch 秒>`。cadence 段一并校，挡「形状像但档对不上」。 */
const EPOCH_RE = /^(.+-updown-([0-9a-z]+)-)(\d{9,10})$/;
/** 1H：`…-up-or-down-<月>-<日>[-<年>]-<时>am|pm-et`。 */
const ET_HOUR_RE = new RegExp(
  `^(.+-up-or-down-)(${MONTH_PATTERN})-(\\d{1,2})(?:-(\\d{4}))?-(\\d{1,2})(am|pm)-et$`,
);
/** daily：`…-up-or-down-on-<月>-<日>[-<年>]`。 */
const ET_DAY_RE = new RegExp(`^(.+-up-or-down-on-)(${MONTH_PATTERN})-(\\d{1,2})(?:-(\\d{4}))?$`);

/**
 * legacy（无年份）形态的年代推断：取**最近的那个不在未来的**候选年。
 *
 * 🔴 **必须偏过去，不能只取「离 now 最近」**：这类 slug 是深链进来的旧窗（无年份文法本身早已停用），
 * 而未来方向的兄弟窗只上架 24~48 小时 ⇒「最近」若落在未来一侧就必然是错的年。错年不只影响月长/闰日，
 * 它还会把 `endMs` 推到未来——而 `endMs` 正是端点缓存分档（B6）的唯一判据，一个早已终局的窗会被
 * 当成「还含 live 窗」发短缓存。
 *
 * 这不是「年代特判」（D7b 禁的是那个）：这里没有任何文法变更日期的知识，判据只有「用户站在的这一页
 * 必须已经存在」。三个候选年都在未来（不可能，除非时钟错）→ 回落最近的那个。
 */
function inferLegacyYear(month: number, day: number, nowMs: number): number {
  const now = etFields(nowMs);
  const nowAxis = calendarAxis(now.year, now.month, now.day);
  const candidates = [now.year - 1, now.year, now.year + 1];
  let best = now.year;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const year of candidates) {
    // 「不在未来」按 ET 日历日比，容一天（daily 的 `+1` 窗当天就已上架）。
    if (calendarAxis(year, month, day) > nowAxis + CALENDAR_DAY_MS) continue;
    const distance = nowAxis - calendarAxis(year, month, day);
    if (distance < bestDistance) {
      best = year;
      bestDistance = distance;
    }
  }
  if (bestDistance !== Number.POSITIVE_INFINITY) return best;
  return candidates.reduce((closest, year) =>
    Math.abs(calendarAxis(year, month, day) - nowAxis) <
    Math.abs(calendarAxis(closest, month, day) - nowAxis)
      ? year
      : closest,
  );
}

/**
 * Anchor 的 slug → 窗口坐标；**解不开就是 `null`**（服务端据此 400，上游一次都不打，B4）。
 *
 * 「能被该 cadence 解析」比正则更紧：它同时挡掉「形状像但 cadence 对不上」（epoch 族连 cadence 段
 * 一起校、1H 与 daily 靠 `-on-` 区分族），而服务端本来就要解析它才能算兄弟窗。
 *
 * `nowMs` 只用于 legacy（无年份）形态的年代推断，见 `inferLegacyYear`。
 */
export function parseWindowSlug(
  slug: string,
  cadence: string,
  nowMs: number,
): WindowSlugAnchor | null {
  if (slug.length === 0 || slug.length > MAX_WINDOW_SLUG_LENGTH) return null;
  if (!isSeriesWindowCadence(cadence)) return null;
  const duration = CADENCE_DURATION_MS[cadence];
  if (duration === undefined) return null;

  if (cadence === "1H") return parseEtHourSlug(slug, nowMs);
  if (cadence === "daily") return parseEtDaySlug(slug, nowMs);
  return parseEpochSlug(slug, cadence, duration);
}

function parseEpochSlug(
  slug: string,
  cadence: SeriesWindowCadence,
  duration: number,
): WindowSlugAnchor | null {
  const match = EPOCH_RE.exec(slug);
  if (match === null) return null;
  const [, prefix, cadenceSegment, epochText] = match;
  // 🔴 slug 里的 cadence 段必须与调用方声明的档一致——否则一个 5M 的 slug 会被当成 15M 的锚，
  // 算出一串**存在但错位**的兄弟窗（比查不到更糟：那是死链的来源）。
  if (prefix === undefined || cadenceSegment !== cadence.toLowerCase()) return null;
  const epochSeconds = Number(epochText);
  const startMs = epochSeconds * SECOND_MS;
  if (!Number.isFinite(startMs)) return null;
  return { cadence, prefix, form: "epoch", startMs, endMs: startMs + duration };
}

function parseEtHourSlug(slug: string, nowMs: number): WindowSlugAnchor | null {
  const match = ET_HOUR_RE.exec(slug);
  if (match === null) return null;
  const [, prefix, monthName, dayText, yearText, hourText, meridiem] = match;
  if (prefix === undefined) return null;
  const month = MONTH_NAMES.indexOf(monthName as (typeof MONTH_NAMES)[number]) + 1;
  const day = Number(dayText);
  const hour12 = Number(hourText);
  if (hour12 < 1 || hour12 > 12) return null;
  const year = yearText === undefined ? inferLegacyYear(month, day, nowMs) : Number(yearText);
  if (!isRealCalendarDate(year, month, day)) return null;
  const hour = meridiem === "am" ? hour12 % 12 : (hour12 % 12) + 12;
  const startMs = etWallClockToUtc(year, month, day, hour);
  return {
    cadence: "1H",
    prefix,
    form: yearText === undefined ? "et-date-hour-legacy" : "et-date-hour",
    startMs,
    endMs: startMs + HOUR_MS,
  };
}

function parseEtDaySlug(slug: string, nowMs: number): WindowSlugAnchor | null {
  const match = ET_DAY_RE.exec(slug);
  if (match === null) return null;
  const [, prefix, monthName, dayText, yearText] = match;
  if (prefix === undefined) return null;
  const month = MONTH_NAMES.indexOf(monthName as (typeof MONTH_NAMES)[number]) + 1;
  const day = Number(dayText);
  const year = yearText === undefined ? inferLegacyYear(month, day, nowMs) : Number(yearText);
  if (!isRealCalendarDate(year, month, day)) return null;
  // 后缀日期 = 窗口**终点**日；起点是前一个 ET 日历日的同一挂钟时刻（DST 那两天自然是 23h/25h）。
  const endMs = etWallClockToUtc(year, month, day, DAILY_BOUNDARY_ET_HOUR);
  const previous = calendarFields(calendarAxis(year, month, day) - CALENDAR_DAY_MS);
  const startMs = etWallClockToUtc(
    previous.year,
    previous.month,
    previous.day,
    DAILY_BOUNDARY_ET_HOUR,
  );
  return {
    cadence: "daily",
    prefix,
    form: yearText === undefined ? "et-date-legacy" : "et-date",
    startMs,
    endMs,
  };
}

// ─────────────────────────────── 兄弟窗 ───────────────────────────────

/**
 * 锚的第 `k` 个兄弟窗的 slug（`k = 0` 即原地重建，round-trip 必须逐字相等）。
 *
 * 🔴 **daily 走 ET 日历日加减、不做 24h 乘法**（D4）：那两个 DST 切换日的窗口是 23h/25h，
 * 按毫秒乘 24h 推会把整串日期漂掉一天。
 */
export function windowSlugAt(anchor: WindowSlugAnchor, k: number): string {
  switch (anchor.form) {
    case "epoch": {
      const duration = CADENCE_DURATION_MS[anchor.cadence]!;
      return encodeEpoch(anchor.prefix, anchor.startMs + k * duration);
    }
    case "et-date-hour":
    case "et-date-hour-legacy":
      // 1H 窗口是**实打实的一小时**（ET 与 UTC 的偏移恒为整小时 ⇒ 挂钟小时与真实小时同相位）⇒ 直接加。
      return encodeEtHour(
        anchor.prefix,
        anchor.startMs + k * HOUR_MS,
        anchor.form === "et-date-hour",
      );
    case "et-date":
    case "et-date-legacy": {
      const end = etFields(anchor.endMs);
      const axis = calendarAxis(end.year, end.month, end.day) + k * CALENDAR_DAY_MS;
      return encodeEtDay(anchor.prefix, axis, anchor.form === "et-date");
    }
  }
}

/** 锚前后各 `range` 个兄弟窗的 slug（含锚本身），oldest → newest。 */
export function windowSlugsAround(anchor: WindowSlugAnchor, range: number): readonly string[] {
  const slugs: string[] = [];
  for (let k = -range; k <= range; k += 1) slugs.push(windowSlugAt(anchor, k));
  return slugs;
}

/**
 * 当前时刻所在窗口的 slug（B8：`Go to live market` 的目标，**零请求、零新算术**）。
 *
 * 判据与 `selectLiveMarkets` 同口径：`endMs > now` 中最早的那个 ⇒ 恰好落在边界秒时，
 * 结束的那个窗已经结束，live 是下一个。
 */
export function liveWindowSlug(anchor: WindowSlugAnchor, nowMs: number): string {
  switch (anchor.form) {
    case "epoch": {
      const duration = CADENCE_DURATION_MS[anchor.cadence]!;
      return encodeEpoch(anchor.prefix, floorToGrid(nowMs, duration));
    }
    case "et-date-hour":
    case "et-date-hour-legacy":
      return encodeEtHour(
        anchor.prefix,
        floorToGrid(nowMs, HOUR_MS),
        anchor.form === "et-date-hour",
      );
    case "et-date":
    case "et-date-legacy": {
      const now = etFields(nowMs);
      const todayAxis = calendarAxis(now.year, now.month, now.day);
      const todayBoundary = etWallClockToUtc(now.year, now.month, now.day, DAILY_BOUNDARY_ET_HOUR);
      // 边界秒（`now === 今天的 ET 12:00pm`）：那个窗已结束 ⇒ live 窗的终点是明天。
      const endAxis = nowMs < todayBoundary ? todayAxis : todayAxis + CALENDAR_DAY_MS;
      return encodeEtDay(anchor.prefix, endAxis, anchor.form === "et-date");
    }
  }
}

/**
 * `Go to live market` 的目标 slug——**本页就是 Live instance（或 slug/cadence 解不开）时为 `null`**。
 *
 * 一个函数把 B8 的两件事一起答完（「该不该出这个按钮」与「点了去哪」）：调用方只有一个判据，
 * 不必自己拼 `parseWindowSlug → liveWindowSlug → 比一比` 那三步——那三步一旦落在壳里，
 * 就成了第二份「谁是 live 窗」的知识（D5 的按钮条件与 B8 的目标必须同源）。
 *
 * 🔴 **零请求**（B8）：目标完全由 codec 算，与端点返回集无关——锚在很久以前时 live 窗根本不在
 * `useSeriesWindows` 那 ±12 个里，靠返回集判会让按钮在最需要它的场景里恰好消失。
 */
export function liveInstanceTargetSlug(
  anchorSlug: string,
  /** `null`（认不出 cadence 的 event）与「不在射程内的档」（weekly+）同处置：不给按钮。 */
  cadence: CryptoCadence | null,
  nowMs: number,
): string | null {
  if (cadence === null) return null;
  const anchor = parseWindowSlug(anchorSlug, cadence, nowMs);
  if (anchor === null) return null;
  const target = liveWindowSlug(anchor, nowMs);
  // 与 **codec 重编的本页 slug** 比，不与传入的原串比：真实 slug 上两者逐字相等（round-trip 单测
  // 钉死），而拿原串比会把任何装饰性差异都误判成「本页不是 live 窗」⇒ 在 live 窗上多出一个
  // 指向自己的按钮。
  return target === windowSlugAt(anchor, 0) ? null : target;
}

// ─────────────────────────────── 投影与切片 ───────────────────────────────

/** gamma market 上与胜负有关的三个字段（**都是 JSON 字符串，不是数组**——实测 quirk）。 */
export interface WindowOutcomeInput {
  readonly closed: boolean;
  readonly outcomes: string | null | undefined;
  readonly outcomePrices: string | null | undefined;
}

function parseJsonStringArray(raw: string | null | undefined): readonly string[] | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.every((v): v is string => typeof v === "string") ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 链上结算结果 → `up` / `down` / `null`（D6）。
 *
 * 🔴🔴 **双条件，缺一不可**：`closed === true` **且** 两个值恰为 `"1"`/`"0"`。
 * 票 01 实测：已结束但尚未结算的窗（`closed:false`）的 `outcomePrices` 是**市场最后成交价**
 * （`["0.0005","0.9995"]`）——不是 `null`、也不是 `["0","0"]`。只写「哪个数大就是谁赢」会把一个
 * 未结算窗渲染成一个**确定的胜负**，直接违反 US 8。
 *
 * `umaResolutionStatuses` **任何档都不当判据**（它只在 5M/15M/4h 恒空，1H/daily 是 `["proposed"]`）。
 */
export function projectWindowOutcome(input: WindowOutcomeInput): WindowOutcome {
  if (!input.closed) return null;
  const prices = parseJsonStringArray(input.outcomePrices);
  if (prices === null || prices.length !== 2) return null;

  const outcomes = parseJsonStringArray(input.outcomes);
  // `outcomes` 恒 `["Up","Down"]`（五档实测一致）；万一顺序反了，按 Up 的真实下标读。
  const upIndex =
    outcomes === null
      ? 0
      : Math.max(
          0,
          outcomes.findIndex((o) => o.trim().toLowerCase() === "up"),
        );
  const downIndex = upIndex === 0 ? 1 : 0;

  const up = prices[upIndex]!.trim();
  const down = prices[downIndex]!.trim();
  if (up === "1" && down === "0") return "up";
  if (up === "0" && down === "1") return "down";
  return null;
}

/**
 * chip 段切片：`-2 · -1 · 原点 · +1`，**Viewport origin 恒居第 3 格**。
 *
 * 🔴 **基准是 Viewport origin，不是 Anchor instance**（PRD D2，supersedes D8a/D8c）：这两者从前是
 * 同一个东西，于是「点一格 = 换锚 = 整行重切」——用户点第 2 格，那一格在他手指底下变成了别的窗口。
 * 拆开之后，**锚只决定哪一格高亮，原点决定排哪些格**；原点什么时候换由
 * `resolveStripViewportOrigin` 一处答完。
 *
 * 🔴 **只排真实返回的那些**（D8b）：gamma 没返的窗（未上架的未来窗 / 被清理的旧窗）根本不占位，
 * 不留空格、不渲灰格——**绝不出现点了落到 "Market not found" 的格子**（本仓刚栽过这个跟头）。
 * ∴ 缺格时相邻位会顺次前移，这是刻意的：行上每一格都点得开。
 *
 * 原点不在返回集里 → 空数组（整行不渲染：导航控件与它所导航的页面必须自洽）。
 */
export function sliceInstanceChips(
  instances: readonly WindowInstance[],
  originSlug: string,
): readonly WindowInstance[] {
  const { ordered, originIndex } = orderAroundOrigin(instances, originSlug);
  if (originIndex === -1) return [];
  return ordered.slice(
    Math.max(0, originIndex - CHIPS_BEFORE_ORIGIN),
    originIndex + CHIPS_AFTER_ORIGIN + 1,
  );
}

/**
 * pill 段切片：原点前第 `-6 · -5 · -4 · -3` 四个窗——「最近几盘怎么走的」一眼扫完。
 *
 * 🔴 **与 chip 段不相交，且方向同为 oldest→newest**：这是**主动订正官网的两个 bug**
 * （它的 pill 覆盖 `-3..-6` 且是 newest→oldest ⇒ 第 `-3` 格被渲染两次，侦查在 4 个选中态下复现）。
 * 不相交由这里的上界（`originIndex - 3 + 1` = chip 段的下界）保证，单测把它钉死。
 *
 * 缺格与「原点不在返回集里」的处置同 `sliceInstanceChips`：只排真实返回的，不补幻影格。
 * 原点前不足 6 格 ⇒ 有几格排几格；不足 3 格 ⇒ 整段消失。
 */
export function sliceInstancePills(
  instances: readonly WindowInstance[],
  originSlug: string,
): readonly WindowInstance[] {
  const { ordered, originIndex } = orderAroundOrigin(instances, originSlug);
  if (originIndex === -1) return [];
  return ordered.slice(
    Math.max(0, originIndex - PILLS_OLDEST_OFFSET),
    Math.max(0, originIndex - PILLS_NEWEST_OFFSET + 1),
  );
}

/**
 * `Past▾` 段：**pill 段之前的全部**（B10）。端点深度 ±12（`WINDOW_SIBLING_RANGE`）⇒ 实际就是 `-12..-7`。
 *
 * 🔴 判据写成「行上没占用的全给它」而不是再抄一遍 `-12..-7` 这个区间：深度是端点那一侧的事实，
 * 抄进切片就成了第二份真相——改深度时必有一边先漂，而漂的表现是**某几个窗口谁都够不着**
 * （既不在行上、也不在下拉里），线上无红灯。四段互补这条由单测钉死。
 *
 * **不分页**（PRD B10）：分页会把一个导航控件变成一个数据面。
 * 空数组 ⇒ 调用方**不渲染那个按钮**（不出现一个点开是空的下拉）。
 */
export function sliceInstancePastMenu(
  instances: readonly WindowInstance[],
  originSlug: string,
): readonly WindowInstance[] {
  const { ordered, originIndex } = orderAroundOrigin(instances, originSlug);
  if (originIndex === -1) return [];
  return ordered.slice(0, Math.max(0, originIndex - PILLS_OLDEST_OFFSET));
}

/**
 * `More▾` 段：**chip 段之后的全部**（B10 ⇒ `+2..+12`）。判据同 `sliceInstancePastMenu`。
 *
 * 🔴 **空是正确形态、不是缺陷**（票 01 实测的上架深度）：daily 只上架 1 个未来窗（已被 chip 的 `+1`
 * 占用）⇒ 这个下拉在 daily 上**恒不出现**；4h 只有 6 个 ⇒ 只有 5 条。验收时别把它判成 bug。
 */
export function sliceInstanceMoreMenu(
  instances: readonly WindowInstance[],
  originSlug: string,
): readonly WindowInstance[] {
  const { ordered, originIndex } = orderAroundOrigin(instances, originSlug);
  if (originIndex === -1) return [];
  return ordered.slice(originIndex + CHIPS_AFTER_ORIGIN + 1);
}

/**
 * 四段切片共用的定序：**不信上游顺序**——时间轴由 `endMs` 定（三族同一口径，D2）。
 *
 * 出门只到包内（`stripViewport` 判「锚落在行上第几格」要的是同一条数轴）：判定与渲染各排各的序，
 * 就会在乱序输入下算出不同的名次——**不出 `.` 门**，壳拿不到也不需要。
 */
export function orderAroundOrigin(
  instances: readonly WindowInstance[],
  originSlug: string,
): { readonly ordered: readonly WindowInstance[]; readonly originIndex: number } {
  const ordered = [...instances].sort((a, b) => a.endMs - b.endMs);
  return { ordered, originIndex: ordered.findIndex((w) => w.slug === originSlug) };
}

/**
 * 谁是 Live instance —— `endMs > now` 中**最早**的那个（与 `selectLiveMarkets` 同口径，B7）。
 *
 * 🔴 服务端只给 `endMs`，这条由**壳逐秒派生**：`live: boolean` 一旦烘进缓存快照就会馊
 * （缓存 15s 内红点会指错格，票 11 判例）。
 */
export function liveInstanceSlug(
  instances: readonly WindowInstance[],
  nowMs: number,
): string | null {
  let live: WindowInstance | null = null;
  for (const instance of instances) {
    if (instance.endMs <= nowMs) continue;
    if (live === null || instance.endMs < live.endMs) live = instance;
  }
  return live?.slug ?? null;
}
