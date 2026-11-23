import type { ReactElement } from "react";
import type BigNumber from "bignumber.js";
import { Area, AreaChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import {
  useLiveProbability,
  usePriceHistories,
  type BinaryPredictionCardView,
  type HeadlineCardView,
  type MultiPredictionCardView,
} from "@sigla/prediction";
import {
  formatChancePercent,
  mergeSeriesRows,
  seriesKey,
  splitTopOutcomes,
} from "@sigla/prediction/shell";
import { ratioToPercent } from "@sigla/shared-kernel";
import { ChartContainer, type ChartConfig } from "@sigla/uikit/ui/chart";

import { outcomeColorVar } from "../outcomePalette";

/**
 * 头条图取**全量档**时间框——横幅要回答的是「当前概率是刚发生的新趋势，还是长期稳定的共识」，
 * 短档看不出来。
 */
const HEADLINE_INTERVAL = "max" as const;

/** 与横幅候选行同一个上限（稿子作者自己定的可读性上限）；顺带把请求突发封死在 4。 */
const HEADLINE_SERIES_LIMIT = 4;

/**
 * 图区**吃满右列剩余高**（`flex-1`），210px 只当下限。
 * 判据：卡与右侧 Hot topics 栏等高（ADR-0086 D8）后，右列比稿多出一截空间——稿那截由页脚行
 * `Ends … · Sigla` 占住，我们没有那行 ⇒ 钉死高度就是卡右下角一块死白。
 * ⚠️ 由此图高**随榜单行数变**（rail 少一行 = 图矮一截），这是等高换来的耦合。
 */
const CHART_CLASS = "aspect-auto min-h-[210px] w-full flex-1";

const CHART_MARGIN = { top: 8, right: 8, bottom: 0, left: 0 };

/**
 * 概率纵轴（0..1 显示为 %）的共用配置。
 * ⚠️ 只共用 **props**、不包成组件——recharts 按 children 的组件类型识别轴，套一层自定义组件它就认不出来。
 */
const PROBABILITY_AXIS = {
  domain: [0, 1] as [number, number],
  ticks: [0, 0.25, 0.5, 0.75, 1],
  tickFormatter: (v: number) => `${ratioToPercent(v).toString()}%`,
  width: 40,
  tickLine: false,
  axisLine: false,
  tick: { fontSize: 10 },
} as const;

/** 图上一条线的身份：dataKey + 图例怎么标它 + 拿谁的实时价。 */
interface ChartSeries {
  /** recharts dataKey（`s0`..），与 `mergeSeriesRows` 的入参同序。 */
  readonly key: string;
  /** 图例显示名（multi = 候选名；binary = `Yes`，照稿）。 */
  readonly name: string;
  /** 线色 = 图例色点色（同源，图例才读得懂）。 */
  readonly color: string;
  /** 该线对应的 clobTokenId（取历史 + 订实时价）。 */
  readonly tokenId: string;
  /** REST 快照概率——WS 未到价（冷启动）时图例的回退值，不然一进页面图例没有百分比。 */
  readonly snapshotChance: BigNumber;
}

/** 图例一项：色点 + 名 + **当前**概率（WS 实时价覆盖 REST 快照，未到价回退快照）。 */
function LegendItem({ series }: { readonly series: ChartSeries }): ReactElement {
  const liveChance = useLiveProbability(series.tokenId);
  const chance = liveChance ?? series.snapshotChance;
  return (
    <span className="text-muted-foreground text-label inline-flex items-center gap-1.5 font-medium">
      <span
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: series.color }}
        aria-hidden="true"
      />
      <span className="max-w-[140px] truncate">{series.name}</span>
      <span className="text-foreground font-mono font-bold tabular-nums">
        {formatChancePercent(chance)}
      </span>
    </span>
  );
}

/** 图例：把图上的线和左边的候选行一一对应起来（≤4 项）。 */
function ChartLegend({ series }: { readonly series: readonly ChartSeries[] }): ReactElement {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-[5px]">
      {series.map((one) => (
        <LegendItem key={one.key} series={one} />
      ))}
    </div>
  );
}

/** series 定义 → ChartContainer 的色映射（`--color-s{i}`）。 */
function toChartConfig(series: readonly ChartSeries[]): ChartConfig {
  return Object.fromEntries(series.map((one) => [one.key, { label: one.name, color: one.color }]));
}

/** 多结果头条：top-4 条序列叠进同一个 SVG + 图例。 */
function MultiHeadlineChart({
  card,
}: {
  readonly card: MultiPredictionCardView;
}): ReactElement | null {
  // 上限严格生效：真实多结果事件可有 20+ 腿，全量取 = 首屏 20+ 请求。
  const { shown } = splitTopOutcomes(card.outcomes, HEADLINE_SERIES_LIMIT);
  const { series: histories } = usePriceHistories(
    shown.map((outcome) => outcome.yesTokenId),
    HEADLINE_INTERVAL,
  );
  const rows = mergeSeriesRows(histories);
  // 线色绑 paletteIndex（与候选行色块同源）——名次交叉时不换色，图例才读得懂。
  const series: ChartSeries[] = shown.map((outcome, i) => ({
    key: seriesKey(i),
    name: outcome.title,
    color: outcomeColorVar(outcome.paletteIndex),
    tokenId: outcome.yesTokenId,
    snapshotChance: outcome.chance,
  }));

  // 取数失败 / 为空 → 整个右列不渲（**含图例**：没有线可标的图例只是把左列的候选行抄一遍）。
  // 横幅主体照常，首屏不塌。
  if (rows.length === 0) return null;
  return (
    <>
      <ChartLegend series={series} />
      <ChartContainer config={toChartConfig(series)} className={CHART_CLASS}>
        <LineChart data={rows} margin={CHART_MARGIN}>
          <CartesianGrid vertical={false} strokeDasharray="2 4" />
          <XAxis dataKey="t" hide />
          <YAxis {...PROBABILITY_AXIS} />
          {series.map((one) => (
            <Line
              key={one.key}
              dataKey={one.key}
              type="monotone"
              stroke={`var(--color-${one.key})`}
              strokeWidth={2}
              dot={false}
              // 某条在某时刻没采样点 → 连过去，而不是断线或补零（补零 = 把「没数据」画成 0）
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ChartContainer>
    </>
  );
}

/** 二元头条：单序列 + 面积填充（照稿）；图例一项 `Yes`（稿的 binary series 即名 `Yes`）。 */
function BinaryHeadlineChart({
  card,
}: {
  readonly card: BinaryPredictionCardView;
}): ReactElement | null {
  const { series: histories } = usePriceHistories([card.yesTokenId], HEADLINE_INTERVAL);
  const rows = mergeSeriesRows(histories);
  const liveChance = useLiveProbability(card.yesTokenId);
  const chance = liveChance ?? card.yesChance;
  // 单序列走涨/跌语义色（照稿：binary 线按 chance≥50% 取 long/short），非候选色板。
  const series: ChartSeries[] = [
    {
      key: seriesKey(0),
      name: "Yes",
      color: chance.gte(0.5) ? "var(--long)" : "var(--short)",
      tokenId: card.yesTokenId,
      snapshotChance: card.yesChance,
    },
  ];

  if (rows.length === 0) return null;
  return (
    <>
      <ChartLegend series={series} />
      <ChartContainer config={toChartConfig(series)} className={CHART_CLASS}>
        <AreaChart data={rows} margin={CHART_MARGIN}>
          <CartesianGrid vertical={false} strokeDasharray="2 4" />
          <XAxis dataKey="t" hide />
          <YAxis {...PROBABILITY_AXIS} />
          <Area
            dataKey={seriesKey(0)}
            type="monotone"
            stroke={`var(--color-${seriesKey(0)})`}
            fill={`var(--color-${seriesKey(0)})`}
            fillOpacity={0.1}
            strokeWidth={2}
            dot={false}
            connectNulls
            isAnimationActive={false}
          />
        </AreaChart>
      </ChartContainer>
    </>
  );
}

/**
 * HeadlineChart — 头条横幅右列：图例 + 概率历史图（照 mockup `FeaturedBanner` 右列还原）。
 *
 * 这是横幅存在的真正理由：静态的一个百分比说明不了任何事——用户要判断当前概率是**刚发生的新趋势**
 * 还是**长期稳定的共识**。故取全量档。
 *
 * **与横幅主体解耦**：取数失败 / 为空 → 本组件渲 null，横幅照常显示，首屏不塌。
 */
export function HeadlineChart({ card }: { readonly card: HeadlineCardView }): ReactElement | null {
  return card.kind === "binary" ? (
    <BinaryHeadlineChart card={card} />
  ) : (
    <MultiHeadlineChart card={card} />
  );
}
