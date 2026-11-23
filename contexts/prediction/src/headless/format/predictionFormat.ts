/**
 * predictionFormat — 预测市场面的**纯格式化 + 布局分流** helper，两壳共用（ADR-0331 §1，SIG-160；经 `/shell` 门发布）。
 * 派生已在 domain 完成，这里只做展示格式化 + 卡片流拆分。全程 BigNumber 输入，仅舍入显示。
 * 概率与美分价都是无量纲赔率（ADR-0132 决策 5），走 `formatPercent`（HALF_UP），不进 quote 四门。
 */
import BigNumber from "bignumber.js";

import { formatPercent, formatRatioPercent, withThousands } from "@sigla/shared-kernel";

import type { MultiOutcomeRow, PredictionCardView, PriceHistorySeries } from "../../index";

const BILLION = new BigNumber(1e9);
const MILLION = new BigNumber(1e6);
const THOUSAND = new BigNumber(1e3);
const endDateFormatters = new Map<string, Intl.DateTimeFormat>();
const startTimeFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * 🔴 `calendar: "gregory"` 是硬要求：th-TH 的 ICU 默认历法是佛历，同一个截止日会渲成 +543 年。
 * formatter 在构造时把系统时区固化进实例 ⇒ 缓存键必须带时区，否则用户改设备时区后整个进程仍按旧时区渲染。
 */
function endDateFormatter(locale: string): Intl.DateTimeFormat {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const key = `${locale}@${timeZone}`;
  const cached = endDateFormatters.get(key);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat(locale, {
    calendar: "gregory",
    month: "short",
    day: "numeric",
  });
  endDateFormatters.set(key, formatter);
  return formatter;
}

function startTimeFormatter(locale: string): Intl.DateTimeFormat {
  const cached = startTimeFormatters.get(locale);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  startTimeFormatters.set(locale, formatter);
  return formatter;
}

/** 多候选卡默认展示的 top 行数（超出收进 "+N more"）。 */
export const MULTI_OUTCOME_LIMIT = 2;

/** 紧凑美元成交量：$1.2B / $25.5M / $340K / $50。 */
export function formatVolume(value: BigNumber): string {
  /* eslint-disable quote-format-gate/no-manual-quote-rounding -- 紧凑量级展示：位数随量级变（0/1 + B/M/K 后缀），不是四门的定长 2dp 口径；方向 HALF_UP 同镜像门（docs/spikes/polymarket-display-rounding） */
  if (value.gte(BILLION)) return `$${withThousands(value.div(BILLION).toFixed(1))}B`;
  if (value.gte(MILLION)) return `$${withThousands(value.div(MILLION).toFixed(1))}M`;
  if (value.gte(THOUSAND)) return `$${withThousands(value.div(THOUSAND).toFixed(0))}K`;
  return `$${withThousands(value.toFixed(0))}`;
  /* eslint-enable quote-format-gate/no-manual-quote-rounding -- 紧凑量级段结束 */
}

/** Yes 概率 → 整百分比字符串（如 `54%`）。 */
export function formatChancePercent(chance: BigNumber): string {
  return `${formatRatioPercent(chance, 0)}%`;
}

/**
 * Yes 概率 → **不带 `%` 的**整百分比数字串（如 `54`）。
 * 给 `ProbGauge` 用：稿里 `%` 是独立的小一号字号（0.62em），数字与单位必须分开渲染。
 */
export function formatChanceValue(chance: BigNumber): string {
  return formatRatioPercent(chance, 0);
}

/**
 * 标的资产现价 → `$65,519.05`（updown 详情页的 Chainlink 现价 / Price to Beat）。
 *
 * 小数位按量级分档：便士级标的（DOGE $0.0727）用 4 位小数保住有效数字，否则 `toFixed(2)` 会显成 `$0.07`
 * 而丢掉整个可读的波动；其余用 2 位。**纯格式化**——舍入只发生在这里，算术在 domain（金融算术硬规则）。
 */
export function formatUnderlyingPrice(price: BigNumber): string {
  const decimals = price.abs().lt(1) ? 4 : 2;
  return `$${withThousands(price.toFixed(decimals))}`;
}

/**
 * 现价相对 Price to Beat 的差值 → `↗ +218.40` / `↘ −218.40` / `→ 0.00`（US 4）。
 *
 * 方向由 domain 的 `beatDirection` 给（`flat` 单列——「正好在线上」既不是越过也不是没越过，
 * 不该被染成涨色误导用户）。**纯格式化**：符号与绝对值都从已算好的 BigNumber 取，这里不做减法。
 */
export function formatBeatDelta(delta: BigNumber, direction: "up" | "down" | "flat"): string {
  const arrow = direction === "up" ? "↗" : direction === "down" ? "↘" : "→";
  const sign = direction === "up" ? "+" : direction === "down" ? "−" : "";
  const magnitude = delta.abs();
  const decimals = magnitude.lt(1) ? 4 : 2;
  return `${arrow} ${sign}${withThousands(magnitude.toFixed(decimals))}`;
}

/** cents（0..100）→ `54¢`。赔率是无量纲值，走 `formatPercent`（ADR-0132 决策 5），不进 quote 四门。 */
export function formatCents(cents: BigNumber): string {
  return `${formatPercent(cents, 0)}¢`;
}

/**
 * Yes 概率（0..1）→ 美分口径展示串（`54¢`）——行式赛事卡的赔率格印的就是这个口径。
 *
 * 与 `formatCents` 分开是因为**入参口径不同**：WS 实时价给的是概率，快照价才是 cents，
 * 两条路要印成同一个数 ⇒ 单位切换只能发生在格式化这一处（同 `formatChancePercent`，纯展示舍入）。
 */
export function formatChanceCents(chance: BigNumber): string {
  return `${formatRatioPercent(chance, 0)}¢`;
}

/** 截止日期 ISO → 本地化「Jul 20」；无 / 非法 → null（UI 省略，不塞假）。 */
export function formatEndDate(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return endDateFormatter(locale).format(date);
}

/**
 * 开赛时间 ISO → 本地化「Jul 26, 2:00 PM」；无 / 非法 → null（UI 省略，不塞假）。
 *
 * 比截止日（`formatEndDate`）**多带时刻**：赛事卡未开打时印的是「还有多久开始」，同一天里几点开赛
 * 是这条信息的全部意义，只印日期等于没说。
 */
export function formatStartTime(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return startTimeFormatter(locale).format(date);
}

export interface OutcomeSplit {
  /** 卡面展示的前 N 行（domain 已按 chance 降序）。 */
  readonly shown: readonly MultiOutcomeRow[];
  /** 收进 "+N more" 的剩余行数（0 = 无更多）。 */
  readonly moreCount: number;
}

/** 多候选行拆成「展示 top-N + 剩余计数」（布局决策，不改 domain 排序）。 */
export function splitTopOutcomes(
  outcomes: readonly MultiOutcomeRow[],
  limit = MULTI_OUTCOME_LIMIT,
): OutcomeSplit {
  return { shown: outcomes.slice(0, limit), moreCount: Math.max(0, outcomes.length - limit) };
}

/** recharts 多序列图的一行：`t` + 每条线一个 `s{i}` 列（缺采样点则该列缺，靠 connectNulls 连过去）。 */
export type MultiSeriesRow = { t: number } & Record<string, number>;

/** 一条线的 dataKey（`s0`..`s3`，与 `mergeSeriesRows` 的入参同序）。 */
export function seriesKey(index: number): string {
  return `s${index}`;
}

/**
 * N 条概率历史序列 → recharts 行（**图数据整形，非业务派生**）。
 *
 * 各 token 的采样点不保证时刻对齐（各自独立请求），故按**时间戳并集**建行、按 t 升序；
 * 某条在某时刻没点 → 该列留空（图上 `connectNulls` 连过去），**不插值、不补零**——补零会
 * 把「没数据」画成「概率 0」。全空序列产出空行集，调用方据此省略图（横幅照常渲）。
 */
export function mergeSeriesRows(series: readonly PriceHistorySeries[]): MultiSeriesRow[] {
  const byTimestamp = new Map<number, MultiSeriesRow>();
  series.forEach((one, index) => {
    for (const point of one.points) {
      const row = byTimestamp.get(point.t) ?? { t: point.t };
      row[seriesKey(index)] = point.probability.toNumber();
      byTimestamp.set(point.t, row);
    }
  });
  return [...byTimestamp.values()].sort((a, b) => a.t - b.t);
}

/**
 * 按标题**大小写不敏感**子串过滤卡片流（issue 05 搜索；纯字符串过滤，非金融派生）。
 * 空 / 纯空白查询 → 原样返回（回默认 Trending 视图，不做无谓拷贝）。
 */
export function filterCardsByQuery(
  cards: readonly PredictionCardView[],
  query: string,
): readonly PredictionCardView[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return cards;
  return cards.filter((card) => card.title.toLowerCase().includes(needle));
}

/**
 * 让分线值 → **带符号**展示串（`-1.5` / `+1.5`；`0` 印成 `0`）。
 *
 * 正号必须显式印出来：让分格 / 让分行印的是「队名 + 线值」，`TOR 1.5` 与 `TOR +1.5` 在赔率语境里是
 * 两回事，而 live 期间主线会换侧（PRD C3）——符号是**唯一能看出换了侧**的信号。
 *
 * 住区块根不住任一面：行式赛事面的六个赔率格与详情页的三档行**同一份**（PRD H4，符号本身由 domain
 * 算完，这里只是格式化）。
 */
export function formatSignedLine(line: BigNumber): string {
  return line.isPositive() && !line.isZero() ? `+${line.toString()}` : line.toString();
}
