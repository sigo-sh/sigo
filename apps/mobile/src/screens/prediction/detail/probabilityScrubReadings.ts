// scrub 读数表（SIGLA-634）—— 手指落在某个采样点上时，**每条线各读什么**，在这里一次算完。
//
// 为什么要预先算成表：读数要在 UI 线程零 `runOnJS` 地跟手（ADR-0120 决策 2），而 `i18n.date` /
// `formatChancePercent` 都只能在 JS 线程跑 ⇒ 把「索引 → 文案」的整张表在渲染期备好，worklet 只按索引取。
//
// 🔒 本文件**不实现任何格式化**（`apps/mobile/AGENTS.md`：金额/时间格式化别开第二处）——格式化函数
// 由调用方注入；本文件只做「锚点索引 ↔ 各线采样点」的对齐。
//
// 索引空间 = **锚线（`series[0]`）的采样点序号**，与 web 壳 hover 同一条口径：十字线吸附到锚线的
// 真实采样点，其余线各取自己距该时刻最近的点（各腿时间戳实测可差 ~1s，见内核 `nearestPricePoint`）。
import type BigNumber from "bignumber.js";

import type { ProbabilitySeries } from "@sigla/prediction";

import { nearestPointIndexByX } from "../../../ui";

export interface ProbabilityScrubFormat {
  /** unix 秒 → 十字线顶部的时间戳文案。 */
  readonly time: (unixSeconds: number) => string;
  /** 概率 ∈ 0..1 → 读数 chip / 图例的文案。 */
  readonly chance: (probability: BigNumber) => string;
}

export interface ProbabilityScrubLine {
  /** 各锚点索引上的读数文案。 */
  readonly chances: readonly string[];
  /** 各锚点索引上的概率（几何用——展示边界 BigNumber → number）。 */
  readonly probabilities: readonly number[];
}

export interface ProbabilityScrubReadings {
  /** 锚线各采样点的时间戳文案（长度 = 索引空间大小）。 */
  readonly timestamps: readonly string[];
  /** 与 `series` 同序；**无采样点的线给空数组**，不造假读数。 */
  readonly lines: readonly ProbabilityScrubLine[];
}

const EMPTY_LINE: ProbabilityScrubLine = { chances: [], probabilities: [] };

export function probabilityScrubReadings(
  series: readonly ProbabilitySeries[],
  format: ProbabilityScrubFormat,
): ProbabilityScrubReadings {
  const anchor = series[0];
  if (anchor === undefined) return { timestamps: [], lines: [] };

  return {
    timestamps: anchor.points.map((point) => format.time(point.t)),
    lines: series.map((line) => {
      if (line.points.length === 0) return EMPTY_LINE;
      // 时间轴与 x 轴同向递增 ⇒ 直接把时间戳当 x 走同一套二分（渲染期一次，非手势路径）。
      const times = line.points.map((point) => ({ x: point.t }));
      const picked = anchor.points.map(
        (anchorPoint) => line.points[nearestPointIndexByX(times, anchorPoint.t)],
      );
      return {
        chances: picked.map((point) =>
          point === undefined ? "" : format.chance(point.probability),
        ),
        probabilities: picked.map((point) =>
          point === undefined ? 0 : point.probability.toNumber(),
        ),
      };
    }),
  };
}
