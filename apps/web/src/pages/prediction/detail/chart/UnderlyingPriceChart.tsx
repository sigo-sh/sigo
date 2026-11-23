/**
 * UnderlyingPriceChart — updown 标的价格曲线（单线 + `Price to Beat` 水平参考线）。
 * ADR-0065 Addendum 9 / PRD D12 · D23。
 *
 * **新建组件而非往 `ProbabilityChart` 堆 variant 开关**（PRD D23）：那边是多线组图 + 图例 + 末端标签 +
 * hover 十字线读数，这边是单线 + 参考线 + 末端当前点 + 价格/时间刻度，形态不同、共用只会得到一个
 * 满是分支的壳。**两图的轴样式刻意逐字一致**（同位置 / 同字号 / 同虚线网格）——一致性靠共用
 * `chartTheme` 常量与相同的 visx 配置达成，不靠合并组件。
 * 同栈（visx + d3-shape）故无新依赖——**不引入 TradingView Lightweight Charts**（官网用的那套）。
 *
 * 域计算全在 `@sigla/prediction` domain（`underlyingXDomain` / `underlyingYDomain`）；本层只做几何 + 格式化。
 * 🔴 纵轴恒含 beat 价 ⇒ 参考线**永远可见**（US 7），也因此官网那个 `Target` 越界指示器在我们这里
 * 永不触发、不做（PRD D25）。
 *
 * 重绘频率与数据频率匹配：数据 1Hz、发布经 feed 层合帧器节流，本组件只是纯渲染，
 * **不自行开 rAF 循环**——官网实测 ~56fps 满帧重绘、数据仅 1Hz，冗余 56×，明确不照抄（PRD D24 / US 33）。
 */
import type { ReactElement } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { AxisBottom, AxisRight } from "@visx/axis";
import { curveLinear } from "@visx/curve";
import { Group } from "@visx/group";
import { ParentSize } from "@visx/responsive";
import { scaleLinear, scaleTime } from "@visx/scale";
import BigNumber from "bignumber.js";
import { line } from "d3-shape";

import type { UnderlyingPricePoint } from "@sigla/prediction";
import { underlyingXDomain, underlyingYDomain } from "@sigla/prediction/shell";

import { LINE_WIDTH, MARGIN, singleSeriesColor } from "./chartTheme";
import {
  axisDecimalsForTicks,
  axisGutterWidth,
  formatAxisUnderlyingPrice,
  makeUnderlyingTimeTickFormatter,
  tickTextAnchor,
} from "./underlyingChartFormat";

/** Y 轴刻度目标数：图高恒为 `CHART_BOX_HEIGHT` ⇒ 不必随尺寸自适应。d3 按圆整阶梯实际会给 4~6 个。 */
const Y_TICK_COUNT = 4;
/**
 * X 轴每个刻度的像素预算。
 *
 * 🔴 比概率图那边的 90 宽得多，不只因为 `15:40:05` 比 `08:00` 长：**d3 时间刻度会吸附到自然间隔**
 * （1/5/15/30s…），请求数只是目标值。实测 60s 跨度上请求 7 个会被吸到 5s 一格 = **13 个标签**（很吵）；
 * 放宽到 140 使目标数落到 5，吸到 15s 一格 = 5 个。
 */
const X_TICK_SPACING = 140;

interface UnderlyingPriceChartProps {
  readonly points: readonly UnderlyingPricePoint[];
  /**
   * `Price to Beat`（窗口起始价）；`null` = 未开始 / 取不到 ⇒ 不画参考线，图照常（US 24）。
   *
   * 收 `number` 是因为它只喂**几何**（visx scale 只认 number）——**不拿它做任何金融算术**，
   * 参考线上那个读数走下面的 `beatLabel`。
   */
  readonly beatPrice: number | null;
  /**
   * 参考线的内联读数（A-18 D7）。**由调用方从 BigNumber 格式化好传进来**，本层不再格式化一次：
   * `beatPrice` 已经过一次 `toNumber()`，拿它重新 format 等于让同一个数在图上与顶卡走了两条精度路径
   * （金融算术硬规则）。`null` ⇒ 只画线不标注。
   */
  readonly beatLabel: string | null;
  /** 曲线语义色：现价在 beat 之上 = 涨色。无 beat 时由调用方给中性判断。 */
  readonly positive: boolean;
}

export function UnderlyingPriceChart(props: UnderlyingPriceChartProps): ReactElement {
  return (
    /* 高度由外框 `ChartBox` 给（ADR-0065 A-17），本图不自带常量——Price 档与 Prob 档共用同一个
       恒高盒，切档才不跳。 */
    <div className="h-full w-full" data-testid="underlying-price-chart">
      <ParentSize>
        {({ width, height }) =>
          width > 0 && height > 0 ? <ChartCanvas {...props} width={width} height={height} /> : null
        }
      </ParentSize>
    </div>
  );
}

function ChartCanvas({
  points,
  beatPrice,
  beatLabel,
  positive,
  width,
  height,
}: UnderlyingPriceChartProps & {
  readonly width: number;
  readonly height: number;
}): ReactElement | null {
  const { t } = useLingui();
  const innerHeight = Math.max(0, height - MARGIN.top - MARGIN.bottom);
  if (innerHeight === 0) return null;

  // 域全部来自 domain 纯函数——横轴随数据延展（下限 60s）、纵轴恒含 beat 价。
  const [xMin, xMax] = underlyingXDomain(points);
  const [yMin, yMax] = underlyingYDomain(points, beatPrice);

  // 🔴 纵轴先算完再定 innerWidth：右侧刻度带宽度由**最长标签**决定（钉死的常数会裁字，见
  // `axisGutterWidth`），而纵轴只依赖 innerHeight ⇒ 这个顺序没有循环依赖。
  const yScale = scaleLinear({ domain: [yMin, yMax], range: [innerHeight, 0] });
  // 刻度取值交给 d3（`@visx/scale` 返回的就是 d3 scale 实例）：它的 {1,2,5}×10ᵏ 阶梯天生跨量级，
  // 不自己在 domain 层写一套（BTC 6 万 ~ DOGE 0.07 之间没有可镜像的官方规则，官网那套 TV 阶梯
  // 含 2.5 步，配零小数会印出 `$63,923` 这种不圆整标签，明确不抄）。
  const yTicks = yScale.ticks(Y_TICK_COUNT);
  const yTickDecimals = axisDecimalsForTicks(yTicks, yMax - yMin);
  const yTickLabels = new Map(
    yTicks.map((tick) => [tick, formatAxisUnderlyingPrice(new BigNumber(tick), yTickDecimals)]),
  );
  const gutter = axisGutterWidth([...yTickLabels.values()], MARGIN.right);

  const innerWidth = Math.max(0, width - MARGIN.left - gutter);
  if (innerWidth === 0) return null;

  const xScale = scaleTime({ domain: [new Date(xMin), new Date(xMax)], range: [0, innerWidth] });
  const formatXTick = makeUnderlyingTimeTickFormatter(xMax - xMin);

  const color = singleSeriesColor(positive);
  const path =
    line<UnderlyingPricePoint>()
      .x((p) => xScale(new Date(p.timestampMs)))
      .y((p) => yScale(p.price.toNumber()))
      .curve(curveLinear)(points as UnderlyingPricePoint[]) ?? "";

  const last = points[points.length - 1];
  const beatY = beatPrice === null ? null : yScale(beatPrice);

  return (
    <svg width={width} height={height} role="img" aria-label={t`Underlying price`}>
      <Group left={MARGIN.left} top={MARGIN.top}>
        {/* 横向网格线：虚线样式与概率图逐字一致（官网 Price 档是实线、Prob 档是虚线，
            内部不自洽 ⇒ 不特判官网）。止于 `innerWidth`，不伸进右侧刻度带。 */}
        {yTicks.map((tick) => (
          <line
            key={tick}
            x1={0}
            x2={innerWidth}
            y1={yScale(tick)}
            y2={yScale(tick)}
            stroke="var(--color-border)"
            strokeDasharray="2 4"
          />
        ))}
        {/* Price to Beat 水平参考线——纵轴恒含它，故永远落在可视区内（US 7）。 */}
        {beatY !== null && (
          <line
            x1={0}
            x2={innerWidth}
            y1={beatY}
            y2={beatY}
            stroke="var(--muted-foreground)"
            strokeWidth={1}
            strokeDasharray="4 4"
            data-testid="beat-reference-line"
          />
        )}
        {/* 参考线的内联标签（ADR-0065 A-18 D7，照稿 `UDPriceChart`）：光有一条虚线要靠颜色猜它是什么。
            数值**与顶卡 `Price to Beat` 逐字同一个格式化器** —— 同屏同一个数不该有两种写法。
            🔴 不会被上缘裁：`underlyingYDomain` 两端各留 8% 余量 ⇒ beat 最高也落在 innerHeight 的
            ~7% 处（≈17px），减去 6px 偏移与字号后仍在 `MARGIN.top` 之内。 */}
        {beatY !== null && beatLabel !== null && (
          <text
            x={4}
            y={beatY - 6}
            fontSize={10}
            fill="var(--color-muted-foreground)"
            className="font-mono"
            data-testid="beat-reference-label"
          >
            <Trans>beat {beatLabel}</Trans>
          </text>
        )}
        {points.length > 0 && (
          <path
            d={path}
            fill="none"
            stroke={color}
            strokeWidth={LINE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
            data-testid="underlying-price-line"
          />
        )}
        {/* 末端当前点标记（US 9）：密集折线里一眼定位「现在」。 */}
        {last !== undefined && (
          <circle
            cx={xScale(new Date(last.timestampMs))}
            cy={yScale(last.price.toNumber())}
            r={3.5}
            fill={color}
            data-testid="underlying-price-cursor"
          />
        )}
        {/* 价格刻度带（官网也在右侧、也无轴线无刻度线）。标签活在 `innerWidth` 之外的留白里，
            beat 参考线止于 `innerWidth` ⇒ 结构上不会与标签重叠，故不需要官网那套碰撞淡化/隐藏。 */}
        <AxisRight
          left={innerWidth}
          scale={yScale}
          tickValues={yTicks}
          tickFormat={(value) => yTickLabels.get(Number(value)) ?? ""}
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
          scale={xScale}
          numTicks={Math.max(2, Math.floor(innerWidth / X_TICK_SPACING))}
          tickFormat={(value) => formatXTick(value as Date)}
          hideAxisLine
          hideTicks
          tickLabelProps={(value) => ({
            fill: "var(--color-muted-foreground)",
            fontSize: 10.5,
            // 最左那个刻度居中会溢出 SVG 左缘被裁（图区左边只有 MARGIN.left = 4px）。
            textAnchor: tickTextAnchor(xScale(value), formatXTick(value as Date), MARGIN.left),
            dy: 2,
          })}
        />
      </Group>
    </svg>
  );
}
