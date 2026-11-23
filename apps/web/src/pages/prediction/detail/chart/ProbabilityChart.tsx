/**
 * ProbabilityChart — 概率历史图（visx 比例尺/轴 + d3-shape 生成 path + d3-interpolate-path morph）。
 *
 * 形态照官方实测三分派（`.scratch/prediction-probability-chart/PRD.md` §官方规格）：
 * 1 条线 = 裸图；2 条线 = 末端跟随标签；3–4 条线 = 顶部图例。**一律不填充面积**（官方无填充）。
 * Y 轴按数据极值自适应（非钉死 [0,1]）；曲线用 **curveLinear**（官方是折线非平滑样条）。
 *
 * 刻意**不用 `@visx/shape` 的 `<LinePath>`**：它不交出中间态 `d` 字符串 → morph 无从下手（见 usePathMorph）。
 * 派生（选线/排序/轴上界/hover 读数）全在 `@sigla/prediction` domain；本层只做几何 + 格式化。
 */
import { useState, type ReactElement, type PointerEvent as ReactPointerEvent } from "react";
import { AxisBottom, AxisRight } from "@visx/axis";
import { curveLinear } from "@visx/curve";
import { localPoint } from "@visx/event";
import { Group } from "@visx/group";
import { ParentSize } from "@visx/responsive";
import { scaleLinear, scaleTime } from "@visx/scale";
import type BigNumber from "bignumber.js";
import { line } from "d3-shape";

import type { ProbabilityChartMode, ProbabilitySeries } from "@sigla/prediction";
import {
  nearestPricePoint,
  probabilityAxisMax,
  probabilityAxisTicks,
  probabilityChartMode,
  probabilityTimeExtent,
} from "@sigla/prediction/shell";

import { outcomeColorVar } from "../../outcomePalette";
import { END_LABEL_RESERVE, MARGIN, singleSeriesColor } from "./chartTheme";
import {
  formatAxisPercent,
  formatChanceDetailed,
  formatHoverTimestamp,
  makeTimeTickFormatter,
} from "./probabilityChartFormat";
import { ProbabilityChartLegend } from "./ProbabilityChartLegend";
import { SeriesLine } from "./SeriesLine";
import { stackToAvoidOverlap } from "./stackLabels";

/**
 * 时间 → x 像素 / 概率 → y 像素。
 * 子组件只需「可调用」，故收窄成函数类型（visx/d3 的 scale 本身即可调用，结构兼容）；
 * 需要 `.invert` 的一侧在 ChartCanvas 内直接用未收窄的 scale。
 */
type XScale = (date: Date) => number;
type YScale = (probability: number) => number;

/** 壳侧视图：domain 序列 + 已定的颜色（下游不再各自查配色）。 */
interface SeriesView extends ProbabilitySeries {
  readonly color: string;
}

interface ProbabilityChartProps {
  readonly series: readonly ProbabilitySeries[];
  /** 单线（binary）时的涨跌语义色，与头部大字同源；多线时无意义、被忽略。 */
  readonly positive: boolean;
}

/** 十字线处一条线的读数。 */
interface HoverReading {
  readonly tokenId: string;
  readonly label: string;
  readonly color: string;
  readonly probability: BigNumber;
  /** 该读数在图内的 y 像素。 */
  readonly y: number;
}

interface HoverState {
  /** 十字线 x 像素（已吸附到首条线的最近采样点）。 */
  readonly x: number;
  readonly timestamp: Date;
  readonly readings: readonly HoverReading[];
}

export function ProbabilityChart({ series, positive }: ProbabilityChartProps): ReactElement {
  const mode = probabilityChartMode(series.length);
  const [hover, setHover] = useState<HoverState | null>(null);

  // 颜色在此一次性定：单线走涨跌语义（同头部大字），多线走 chart token 池。
  const views: SeriesView[] = series.map((line_) => ({
    ...line_,
    color: mode === "bare" ? singleSeriesColor(positive) : outcomeColorVar(line_.colorIndex),
  }));

  // 图例数字 hover 时跟随十字线、否则显末点（官方：图例是活的读数面板）。
  const legendValues = new Map<string, BigNumber>(
    hover
      ? hover.readings.map((reading) => [reading.tokenId, reading.probability])
      : views.map((view) => [view.tokenId, view.latest]),
  );

  /*
    🔴 高度**由外框给**、不由本组件定（ADR-0065 A-17）：外面那个 `ChartBox` 恒高，图例 `shrink-0`
    占它该占的，SVG `flex-1` 吃余量。所以「有没有图例」「图例窄屏换几行」都不改变卡的高度
    ——加载完不跳是结构性的，不是把占位调到恰好等高。
  */
  return (
    <div className="flex h-full flex-col gap-1.5">
      {mode === "legend" && <ProbabilityChartLegend series={views} values={legendValues} />}
      <div className="min-h-0 w-full flex-1">
        <ParentSize>
          {({ width, height }: { width: number; height: number }) =>
            width > 0 && height > 0 ? (
              <ChartCanvas
                views={views}
                width={width}
                height={height}
                mode={mode}
                hover={hover}
                onHover={setHover}
              />
            ) : null
          }
        </ParentSize>
      </div>
    </div>
  );
}

interface ChartCanvasProps {
  readonly views: readonly SeriesView[];
  readonly width: number;
  /** SVG 高度——由恒高外框减去图例后剩下的量（`ParentSize` 量出来），不是常量。 */
  readonly height: number;
  readonly mode: ProbabilityChartMode;
  readonly hover: HoverState | null;
  readonly onHover: (hover: HoverState | null) => void;
}

const CLIP_ID = "prob-chart-left";

function ChartCanvas({
  views,
  width,
  height,
  mode,
  hover,
  onHover,
}: ChartCanvasProps): ReactElement {
  // 末端标签模式：右侧多留一条带给标签，Y 轴再右移到带外侧（否则标签与刻度互相覆盖）。
  const labelReserve = mode === "endLabels" ? END_LABEL_RESERVE : 0;
  const innerWidth = Math.max(1, width - MARGIN.left - MARGIN.right - labelReserve);
  const innerHeight = Math.max(1, height - MARGIN.top - MARGIN.bottom);

  const extent = probabilityTimeExtent(views);
  const [minT, maxT] = extent ?? [0, 1];
  const axisMax = probabilityAxisMax(views);
  const axisTicks = probabilityAxisTicks(axisMax);

  const timeScale = scaleTime({
    domain: [new Date(minT * 1000), new Date(maxT * 1000)],
    range: [0, innerWidth],
  });
  // 渲染边界：BigNumber → number 作几何（domain 已完成全部金融派生）。
  const linearScale = scaleLinear({
    domain: [0, axisMax.toNumber()],
    range: [innerHeight, 0],
  });
  const xScale: XScale = timeScale;
  const yScale: YScale = linearScale;

  const buildPath = line<{ readonly t: number; readonly probability: BigNumber }>()
    .x((point) => xScale(new Date(point.t * 1000)))
    .y((point) => yScale(point.probability.toNumber()))
    .curve(curveLinear);

  // 轴标签直接取自 BigNumber 刻度（不把 number 再解析回 BigNumber）。
  const tickLabels = new Map(axisTicks.map((tick) => [tick.toNumber(), formatAxisPercent(tick)]));
  const tickFormatX = makeTimeTickFormatter(maxT - minT);

  function handleMove(event: ReactPointerEvent<SVGRectElement>): void {
    const point = localPoint(event);
    const first = views[0];
    if (!point || !first) return;
    const x = Math.min(Math.max(point.x - MARGIN.left, 0), innerWidth);
    const hoveredSeconds = timeScale.invert(x).getTime() / 1000;

    const anchor = nearestPricePoint(first.points, hoveredSeconds);
    if (!anchor) return;

    // 用 flatMap 而非 for-of：eslint-plugin-react 的 jsx-no-literals 在 .tsx 里对 for-of 的
    // 变量绑定（init=null）null-deref 崩溃（同 eslint.config.mjs 已记录的那个上游 bug）。
    const readings: HoverReading[] = views.flatMap((view) => {
      const nearest = nearestPricePoint(view.points, hoveredSeconds);
      if (!nearest) return [];
      return [
        {
          tokenId: view.tokenId,
          label: view.label,
          color: view.color,
          probability: nearest.probability,
          y: yScale(nearest.probability.toNumber()),
        },
      ];
    });

    onHover({
      // 吸附到真实采样点（非自由跟随）——官方十字线落在整点采样上。
      x: xScale(new Date(anchor.t * 1000)),
      timestamp: new Date(anchor.t * 1000),
      readings,
    });
  }

  return (
    <svg width={width} height={height} className="overflow-visible" data-testid="probability-chart">
      <defs>
        <clipPath id={CLIP_ID}>
          <rect x={0} y={0} width={hover?.x ?? 0} height={innerHeight} />
        </clipPath>
      </defs>

      <Group left={MARGIN.left} top={MARGIN.top}>
        {axisTicks.map((tick) => (
          <line
            key={tick.toString()}
            x1={0}
            x2={innerWidth + labelReserve}
            y1={yScale(tick.toNumber())}
            y2={yScale(tick.toNumber())}
            stroke="var(--color-border)"
            strokeDasharray="2 4"
          />
        ))}

        {views.map((view) => (
          <SeriesLine
            key={view.tokenId}
            d={buildPath(view.points) ?? ""}
            color={view.color}
            clipId={hover ? CLIP_ID : null}
          />
        ))}

        <EndDots views={views} xScale={xScale} yScale={yScale} />

        {mode === "endLabels" && <EndLabels views={views} xScale={xScale} yScale={yScale} />}

        {hover && <HoverLayer hover={hover} innerHeight={innerHeight} />}

        <AxisRight
          left={innerWidth + labelReserve}
          scale={linearScale}
          tickValues={axisTicks.map((tick) => tick.toNumber())}
          tickFormat={(value) => tickLabels.get(Number(value)) ?? ""}
          hideAxisLine
          hideTicks
          tickLabelProps={() => ({
            fill: "var(--color-muted-foreground)",
            fontSize: 10.5,
            dx: 4,
            dy: 3,
          })}
        />
        <AxisBottom
          top={innerHeight}
          scale={timeScale}
          numTicks={Math.max(2, Math.floor(innerWidth / 90))}
          tickFormat={(value) => tickFormatX(value as Date)}
          hideAxisLine
          hideTicks
          tickLabelProps={() => ({
            fill: "var(--color-muted-foreground)",
            fontSize: 10.5,
            textAnchor: "middle",
            dy: 2,
          })}
        />

        {/* 事件捕获层：盖满图区，接 hover。 */}
        <rect
          x={0}
          y={0}
          width={innerWidth}
          height={innerHeight}
          fill="transparent"
          onPointerMove={handleMove}
          onPointerLeave={() => onHover(null)}
        />
      </Group>
    </svg>
  );
}

interface DotsProps {
  readonly views: readonly SeriesView[];
  readonly xScale: XScale;
  readonly yScale: YScale;
}

/** 末端圆点（官方形态：实心点 + 同色低透明光晕）。 */
function EndDots({ views, xScale, yScale }: DotsProps): ReactElement {
  return (
    <>
      {views.flatMap((view) => {
        const last = view.points[view.points.length - 1];
        if (!last) return [];
        return [
          <circle
            key={view.tokenId}
            cx={xScale(new Date(last.t * 1000))}
            cy={yScale(last.probability.toNumber())}
            r={3}
            fill={view.color}
            stroke={view.color}
            strokeOpacity={0.25}
            strokeWidth={4}
          />,
        ];
      })}
    </>
  );
}

/** 2 条线时的末端跟随标签（名字 + 一位小数 %）；两标签太近时下压错开，防重叠。 */
function EndLabels({ views, xScale, yScale }: DotsProps): ReactElement {
  const entries = views.flatMap((view) => {
    const last = view.points[view.points.length - 1];
    if (!last) return [];
    return [
      {
        tokenId: view.tokenId,
        label: view.label,
        color: view.color,
        value: formatChanceDetailed(last.probability),
        x: xScale(new Date(last.t * 1000)),
        y: yScale(last.probability.toNumber()),
      },
    ];
  });

  return (
    <>
      {stackToAvoidOverlap(entries).map((entry) => (
        <g key={entry.tokenId} transform={`translate(${entry.x + 8}, 0)`}>
          <text y={entry.placedY - 4} fill={entry.color} fontSize={11} fontWeight={600}>
            {entry.label}
          </text>
          <text y={entry.placedY + 10} fill={entry.color} fontSize={13} fontWeight={700}>
            {entry.value}
          </text>
        </g>
      ))}
    </>
  );
}

interface HoverLayerProps {
  readonly hover: HoverState;
  readonly innerHeight: number;
}

/** 十字线 + 顶部时间戳 + 每线读数 chip（贴该线 y、重叠时错位堆叠）——照官方形态。 */
function HoverLayer({ hover, innerHeight }: HoverLayerProps): ReactElement {
  return (
    <>
      <line
        x1={hover.x}
        x2={hover.x}
        y1={0}
        y2={innerHeight}
        stroke="var(--color-border)"
        strokeWidth={1}
      />
      <text
        x={hover.x}
        y={-1}
        fill="var(--color-muted-foreground)"
        fontSize={10.5}
        textAnchor="middle"
      >
        {formatHoverTimestamp(hover.timestamp)}
      </text>
      {stackToAvoidOverlap(hover.readings).map((reading) => (
        <g key={reading.tokenId} transform={`translate(${hover.x + 6}, ${reading.placedY})`}>
          <rect
            x={0}
            y={-8}
            width={reading.label.length * 6 + 46}
            height={16}
            rx={3}
            fill="var(--color-card)"
            stroke="var(--color-border)"
          />
          <rect x={0} y={-8} width={2.5} height={16} fill={reading.color} />
          <text x={7} y={3.5} fontSize={10} fill="var(--color-foreground)">
            {reading.label}
            <tspan fontWeight={700}> {formatChanceDetailed(reading.probability)}</tspan>
          </text>
        </g>
      ))}
    </>
  );
}
