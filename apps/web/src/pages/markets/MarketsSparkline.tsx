import { MARKETS_SPARKLINE_GEOMETRY } from "./useMarketSparklines";

const { width, height } = MARKETS_SPARKLINE_GEOMETRY;

/** 迷你走势线；颜色走 `currentColor`，由调用方的涨跌 text 色决定。无数据时占位留空，不画编出来的线。 */
export function MarketsSparkline({
  points,
  className,
}: {
  readonly points: string | undefined;
  readonly className?: string;
}) {
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      aria-hidden="true"
      className={className}
    >
      {points === undefined ? null : (
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
