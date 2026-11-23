// 策略的权益曲线（SIGLA-1881 回测页 / SIGLA-1882 部署页共用）：主线 = 策略权益；可选一条虚线对照（回测的「买入持有」）；可选几条水平
// 参考线（初始资金、峰值、触发回撤上限的权益）。金额是十进制串，喂图前换成数只为画坐标（渲染几何，不再参与计算）。
import { useLingui } from "@lingui/react/macro";
import { CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";

import { formatDate, formatOfficialQuote, safeBN } from "@sigla/shared-kernel";
import { ChartContainer, type ChartConfig } from "@sigla/uikit/ui/chart";

const CHART_CONFIG = {} satisfies ChartConfig;

/** 喂图前降到至多这么多点（只要形状）。 */
const MAX_POINTS = 240;

export interface EquityChartPoint {
  readonly time: number;
  readonly equity: string;
  /** 对照线（回测的买入持有）；没有就不画。 */
  readonly compare?: string;
}

export interface EquityReferenceLine {
  readonly value: string;
  readonly tone: "muted" | "destructive" | "solid";
  readonly label: string;
}

function sampled<T>(points: readonly T[]): readonly T[] {
  if (points.length <= MAX_POINTS) return points;
  const step = (points.length - 1) / (MAX_POINTS - 1);
  return Array.from(
    { length: MAX_POINTS },
    (_, slot) => points[Math.round(slot * step)] ?? points[0]!,
  );
}

const plot = (value: string) => safeBN(value).toNumber();

export function StrategyEquityChart({
  points,
  references = [],
  height,
  ariaLabel,
}: {
  readonly points: readonly EquityChartPoint[];
  readonly references?: readonly EquityReferenceLine[];
  readonly height: number;
  readonly ariaLabel: string;
}) {
  const { i18n } = useLingui();
  const data = sampled(points).map((point) => ({
    time: point.time,
    equity: plot(point.equity),
    ...(point.compare === undefined ? {} : { compare: plot(point.compare) }),
    raw: point.equity,
  }));
  const hasCompare = points.some((point) => point.compare !== undefined);
  return (
    <div role="img" aria-label={ariaLabel} style={{ height }}>
      <ChartContainer config={CHART_CONFIG} className="aspect-auto h-full w-full">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="4 8" />
          <XAxis
            dataKey="time"
            type="number"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(value: number) => formatDate(value, i18n.locale)}
            tickLine={false}
            axisLine={false}
            minTickGap={48}
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
          />
          <YAxis
            domain={["auto", "auto"]}
            tickFormatter={(value: number) => formatOfficialQuote(String(value))}
            width={64}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
          />
          <Tooltip
            isAnimationActive={false}
            formatter={(value) =>
              typeof value === "number" ? formatOfficialQuote(String(value)) : ""
            }
            labelFormatter={(label) =>
              typeof label === "number" ? formatDate(label, i18n.locale) : ""
            }
          />
          {references.map((line) => (
            <ReferenceLine
              key={line.label}
              y={plot(line.value)}
              stroke={
                line.tone === "destructive" ? "var(--destructive)" : "var(--muted-foreground)"
              }
              strokeDasharray={line.tone === "solid" ? undefined : "4 4"}
              ifOverflow="extendDomain"
              label={{
                value: line.label,
                position: "insideTopRight",
                fontSize: 11,
                fill:
                  line.tone === "destructive" ? "var(--destructive)" : "var(--muted-foreground)",
              }}
            />
          ))}
          {hasCompare ? (
            <Line
              dataKey="compare"
              type="linear"
              stroke="var(--muted-foreground)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
              dot={false}
              isAnimationActive={false}
            />
          ) : null}
          <Line
            dataKey="equity"
            type="linear"
            stroke="var(--chart-1)"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
    </div>
  );
}
