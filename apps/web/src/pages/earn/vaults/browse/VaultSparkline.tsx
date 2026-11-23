import { useId } from "react";

import { safeBN } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import type { VaultAprTone } from "@sigla/vaults";

/**
 * SVG 像素坐标 → path 串。**渲染几何，不是 quote 金额**——入参已经是算好的像素数，
 * 不属 ADR-0132 四门（门管的是印给用户看的钱）。
 */
function svgCoord(px: number): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 见上：像素坐标不是金额，2 位是 path 串精度不是展示口径
  return px.toFixed(2);
}

interface VaultSparklineProps {
  readonly values: readonly string[];
  /** 涨跌色——按所选 range 自己的序列首尾变化判断（SIGLA-1295），不是 vault 固定的 APR。 */
  readonly tone: VaultAprTone;
  readonly className?: string;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

const WIDTH = 88;
const HEIGHT = 30;
const PADDING = 6;

function toPoints(values: readonly string[]): readonly Point[] {
  const bns = values.map((value) => safeBN(value));
  const first = bns[0];
  if (first === undefined) return [];

  const min = bns.reduce((current, value) => (value.lt(current) ? value : current), first);
  const max = bns.reduce((current, value) => (value.gt(current) ? value : current), first);
  const range = max.minus(min);
  const step = bns.length > 1 ? WIDTH / (bns.length - 1) : 0;
  const drawableHeight = HEIGHT - PADDING * 2;

  return bns.map((value, index) => {
    // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 归一化比例（0~1）落到像素高度的中转，是渲染几何不是金额展示
    const ratio = range.isZero() ? 0.5 : Number(value.minus(min).div(range).toFixed(6));
    return {
      x: bns.length > 1 ? index * step : WIDTH / 2,
      y: PADDING + (1 - ratio) * drawableHeight,
    };
  });
}

function toSmoothLinePath(points: readonly Point[]): string {
  const first = points[0];
  if (first === undefined) return "";

  return points.slice(1).reduce(
    (path, point, index) => {
      const prev = points[index];
      if (!prev) return path;
      const midX = (prev.x + point.x) / 2;
      const midY = (prev.y + point.y) / 2;
      return `${path} Q ${svgCoord(prev.x)} ${svgCoord(prev.y)} ${svgCoord(midX)} ${svgCoord(midY)} T ${svgCoord(point.x)} ${svgCoord(point.y)}`;
    },
    `M ${svgCoord(first.x)} ${svgCoord(first.y)}`,
  );
}

function toAreaPath(linePath: string): string {
  if (!linePath) return "";
  return `${linePath} L ${WIDTH} ${HEIGHT} L 0 ${HEIGHT} Z`;
}

export function VaultSparkline({
  values,
  tone,
  className,
}: VaultSparklineProps): React.ReactElement {
  const gradientId = useId().replace(/:/g, "");
  const points = toPoints(values);
  const linePath = toSmoothLinePath(points);
  const lastPoint = points.at(-1);

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      aria-hidden
      className={cn(
        "h-[30px] w-[88px] overflow-visible",
        tone === "negative" ? "text-short" : "text-long",
        className,
      )}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={toAreaPath(linePath)} fill={`url(#${gradientId})`} />
      <path
        d={linePath}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
      {lastPoint && <circle cx={lastPoint.x} cy={lastPoint.y} r="3.2" fill="currentColor" />}
    </svg>
  );
}
