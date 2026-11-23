/**
 * probabilitySeries — 概率图的多线序列投影 + 轴/读数派生（ADR-0009 归一化投影）。
 *
 * 「画哪几条线、什么顺序、Y 轴到哪、hover 读到什么」全是**派生**（不是格式化）→ 归 domain，
 * 不在组件/hook 里裸算。壳只拿现成 series + 数字做几何。
 *
 * 形态判据全部由**实地观测官方前端**坐实（`.scratch/prediction-probability-chart/PRD.md` §官方规格）：
 * - `binary` 只画 Yes 一条线（官方 binary 图就一条）。
 * - `multi` 画 **top 4 按概率降序**——`fed-decision-in-july-181` 有 5 个市场、官方只画 4 条（硬上限）；
 *   `next-prime-minister-of-ethiopia` 的 Gedion（$52M vol）高于 Shimelis（$41M）却没上图 ⇒ **排概率不排量**。
 */
import BigNumber from "bignumber.js";

import type { PricePoint } from "../../entities/PricePoint";
import type { DetailOutcomeRow, EventDetailView } from "./eventDetail";

/** 图上最多同时画几条线（官方硬上限，实测坐实）。 */
export const MAX_CHART_SERIES = 4;

/** Y 轴刻度档数（官方实测：0/15/30/45/60% 与 0/25/50/75/100% 均为 5 档）。 */
const AXIS_TICK_COUNT = 5;
/** 刻度间隔数 = 档数 − 1。 */
const AXIS_INTERVALS = AXIS_TICK_COUNT - 1;

/** 无数据时的兜底上界（不让 Y 域塌成 0 宽）。 */
const AXIS_FALLBACK_MAX = new BigNumber("0.1");

const ZERO = new BigNumber(0);
const ONE = new BigNumber(1);

/**
 * 单线（binary）自适应时可选的刻度间隔（概率单位；= 1 / 2 / 5 / 10 / 20 / 25 **百分点**）。
 *
 * `{1,2,5}×10ⁿ` 的 nice 家族 + 25（唯一能让轴正好落在 100% 的那档）。**刻意不含 2.5**：
 * 2.5pp 的间隔会印出 `2.5% / 7.5%` 这种碎刻度，而官方刻度恒为整数百分比。
 * 升序——`probabilityAxisMax` 靠 `find` 取「第一个 ≥ 需求」的那档。
 */
const NICE_AXIS_STEPS = ["0.01", "0.02", "0.05", "0.1", "0.2", "0.25"].map(
  (step) => new BigNumber(step),
);
/** 最大可选间隔（25pp × 4 = 100%）——`find` 的类型兜底，概率 ≤ 1 时不会真的落到它。 */
const MAX_NICE_AXIS_STEP = new BigNumber("0.25");

/** 图上的一条线。 */
export interface ProbabilitySeries {
  /** clobTokenId（历史序列 + 实时价的 key）= 该行 Yes 侧 token。 */
  readonly tokenId: string;
  /** 展示名：binary = Yes 侧 label；multi = 候选名。 */
  readonly label: string;
  /**
   * 配色槽位——**壳映射到 chart token**，domain 不认颜色（ADR-0061：token 优先于像素）。
   * 取自行的 `paletteIndex`（**原始位次，非名次**）：本页接实时价 + 定时重拉，名次交叉是必然事件，
   * 色若绑名次候选会随行情换色。CONTEXT.md §paletteIndex。
   */
  readonly colorIndex: number;
  readonly points: readonly PricePoint[];
  /** 末点概率（末端标签 / 图例读数）。 */
  readonly latest: BigNumber;
}

/** 图的形态——**按线数分派**（非按 event kind：multi 事件也可能只剩 2 条活跃腿）。 */
export type ProbabilityChartMode =
  /** 1 条线：无图例、无末端标签（页面头部已有大字读数）。 */
  | "bare"
  /** 2 条线：末端跟随标签（名字 + %），无图例。 */
  | "endLabels"
  /** 3–4 条线：顶部图例（色点 + 名字 + 当前 %），无末端标签（会重叠）。 */
  | "legend";

/**
 * 要画的腿（binary → 只 Yes；multi → **剔除已结算腿后**取 top 4 降序）。
 * 序列拉取与投影共用，保证 key 一致。
 *
 * 剔除已结算是**官方行为**（实测坐实）：World Cup 60 个市场里 `active && !closed` 恰为
 * Spain + Argentina 两个，官方就画这两条；England/France/Brazil 等已淘汰腿价钉死 0、
 * 被官方折进 "View resolved" 不上图。不剔的话 top 4 会被这些垂直插到 0 的死线占坑。
 */
export function chartRows(detail: EventDetailView): readonly DetailOutcomeRow[] {
  if (detail.kind !== "multi") return [detail.headline];
  return detail.outcomes.filter((row) => !row.isResolved).slice(0, MAX_CHART_SERIES);
}

/** 要拉历史的 clobTokenId 列表（喂 `usePriceHistories`）——每行取其 **Yes 侧** token。 */
export function chartTokenIds(detail: EventDetailView): string[] {
  return chartRows(detail).map((row) => row.yes.tokenId);
}

/**
 * 组装多线序列（入参与 `chartTokenIds` **同序同长**，按下标对回）。
 * 无历史点的腿**整条剔除**（不画空线、不占图例位）——但配色仍绑 `paletteIndex`，剔除不会让其余线换色。
 */
export function projectProbabilitySeries(
  detail: EventDetailView,
  histories: readonly { readonly tokenId: string; readonly points: readonly PricePoint[] }[],
): ProbabilitySeries[] {
  const pointsByToken = new Map(histories.map((entry) => [entry.tokenId, entry.points]));
  return chartRows(detail).flatMap((row): ProbabilitySeries[] => {
    const points = pointsByToken.get(row.yes.tokenId) ?? [];
    const last = points[points.length - 1];
    if (last === undefined) return [];
    return [
      {
        tokenId: row.yes.tokenId,
        label: row.label,
        colorIndex: row.paletteIndex,
        points,
        latest: last.probability,
      },
    ];
  });
}

export function probabilityChartMode(seriesCount: number): ProbabilityChartMode {
  if (seriesCount <= 1) return "bare";
  if (seriesCount === 2) return "endLabels";
  return "legend";
}

/**
 * Y 轴上界——**按线数分两套规则**（ADR-0065 A-16.1，2026-07-31 实测 6 个官方事件）。
 *
 * - **多线（≥2）恒钉 `[0,1]`** ⇒ 刻度恒 0/25/50/75/100。5 个样本零例外，含 `fed-decision-in-september`
 *   那个 **max 仅 78% 却仍画到 100%** 的 decisive 样本——任何自适应规则都会把它截在 80。
 * - **单线（binary）仍按极值自适应**，但间隔取 nice 档（`NICE_AXIS_STEPS`）：
 *   间隔 = 第一个 ≥ `max ÷ 4` 的 nice 档，上界 = 4 × 间隔。
 *   实拍 `bitcoin-more-valuable-than-any-company-before-2027`：max 35% → 间隔 10pp → 轴 40%，
 *   刻度 0/10/20/30/40 ✓（旧的 `ceil(max%/4)` 规则会给 0/9/18/27/36，对不上）。
 *
 * ⚠️ **本函数的规则会过期**：轴是纯视觉约定，上游一改没有任何测试/类型会红。旧版公式当时精确复现了
 * 两个真实样本（57.9%→60、96.2%→100），今天那两个形态已是多线恒 100 —— **每次碰轴都要重量**，
 * 别把上一次的实测当常量。
 *
 * ⚠️ **恒锚 0**：官方在数据整体离 0 较远时会把下界抬离 0（旧实测某事件 1M 档 10/13/16/19/22），
 * 判据无法从有限观测可靠反推，且概率图的 0% 本身有语义。
 */
export function probabilityAxisMax(series: readonly ProbabilitySeries[]): BigNumber {
  if (series.length >= 2) return ONE;

  let max = ZERO;
  for (const line of series) {
    for (const point of line.points) {
      if (point.probability.isGreaterThan(max)) max = point.probability;
    }
  }
  if (max.isLessThanOrEqualTo(ZERO)) return AXIS_FALLBACK_MAX;

  const rawStep = max.div(AXIS_INTERVALS);
  const step =
    NICE_AXIS_STEPS.find((candidate) => candidate.isGreaterThanOrEqualTo(rawStep)) ??
    MAX_NICE_AXIS_STEP;
  return step.times(AXIS_INTERVALS);
}

/** Y 轴刻度值（0 → axisMax 等分 5 档；配合上界规则，恒为整数百分比）。 */
export function probabilityAxisTicks(axisMax: BigNumber): BigNumber[] {
  const ticks: BigNumber[] = [];
  for (let i = 0; i < AXIS_TICK_COUNT; i += 1) {
    ticks.push(axisMax.times(i).div(AXIS_INTERVALS));
  }
  return ticks;
}

/** 全线时间跨度 `[最早, 最晚]`（unix 秒）；无点 → null。各腿时间戳不严格对齐 → 取并集。 */
export function probabilityTimeExtent(
  series: readonly ProbabilitySeries[],
): readonly [number, number] | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const line of series) {
    for (const point of line.points) {
      if (point.t < min) min = point.t;
      if (point.t > max) max = point.t;
    }
  }
  if (min === Number.POSITIVE_INFINITY) return null;
  return [min, max];
}

/**
 * 距 `t`（unix 秒）最近的采样点——hover 读数用。
 *
 * 用「最近点」而非几何二分：曲线是 **curveLinear**（照官方折线形态），折线段在数据空间与屏幕空间之间
 * 是仿射映射，**不存在** `curveMonotoneX` 那种「插值偏离可见线」的问题 → 无需在 DOM path 上按弧长二分。
 * 各腿时间戳可差 ~1s（实测 batch 响应），故逐腿各自取最近点。
 */
export function nearestPricePoint(points: readonly PricePoint[], t: number): PricePoint | null {
  let best: PricePoint | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (const point of points) {
    const gap = Math.abs(point.t - t);
    if (gap < bestGap) {
      bestGap = gap;
      best = point;
    }
  }
  return best;
}
