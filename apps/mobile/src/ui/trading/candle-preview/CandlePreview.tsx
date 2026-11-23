// 自建原语 · 配色预览蜡烛图（SIGLA-803）—— 对照设计稿 `screen-colors.jsx` `CandlePreview`：
// 固定 OHLC 示例数据（不接真实行情），纯做「这套配色长什么样」的静态展示。
import { Fragment } from "react";
import { Line, Rect, Svg } from "react-native-svg";

const CANDLES: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.52, 0.6, 0.5, 0.58],
  [0.58, 0.63, 0.55, 0.56],
  [0.56, 0.58, 0.44, 0.46],
  [0.46, 0.5, 0.4, 0.49],
  [0.49, 0.52, 0.42, 0.43],
  [0.43, 0.55, 0.41, 0.54],
  [0.54, 0.58, 0.5, 0.52],
  [0.52, 0.56, 0.45, 0.47],
  [0.47, 0.66, 0.46, 0.64],
  [0.64, 0.72, 0.6, 0.7],
  [0.7, 0.74, 0.64, 0.66],
  [0.66, 0.8, 0.65, 0.78],
];

interface CandlePreviewProps {
  /** 涨色（--long 口径） */
  up: string;
  /** 跌色（--short 口径） */
  down: string;
  width?: number;
  height?: number;
  /** 展示几根蜡烛，默认取 `CANDLES` 全部 12 根。 */
  count?: number;
}

export function CandlePreview({
  up,
  down,
  width = 108,
  height = 44,
  count = 12,
}: CandlePreviewProps) {
  const candles = CANDLES.slice(0, count);
  const columnWidth = width / count;
  const barWidth = Math.max(3, columnWidth * 0.52);
  const toY = (value: number) => height - ((value - 0.34) / 0.52) * height;

  return (
    <Svg width={width} height={height}>
      {candles.map(([open, high, low, close], index) => {
        const color = close >= open ? up : down;
        const x = index * columnWidth + columnWidth / 2;
        const yOpen = toY(open);
        const yClose = toY(close);
        return (
          <Fragment key={index}>
            <Line x1={x} x2={x} y1={toY(high)} y2={toY(low)} stroke={color} strokeWidth={1.2} />
            <Rect
              x={x - barWidth / 2}
              y={Math.min(yOpen, yClose)}
              width={barWidth}
              height={Math.max(1.5, Math.abs(yClose - yOpen))}
              fill={color}
              rx={0.5}
            />
          </Fragment>
        );
      })}
    </Svg>
  );
}
