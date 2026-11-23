import BigNumber from "bignumber.js";

import type { CurvePoint } from "../../../../ui";

export interface FundingChartGeometry {
  readonly points: readonly CurvePoint[];
  readonly zeroY: number;
}

const DEFAULT_PADDING = 4;

function roundLayoutValue(value: number): number {
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- SVG 像素坐标截到 0.01，不是金额展示
  return new BigNumber(value).decimalPlaces(2, BigNumber.ROUND_HALF_UP).toNumber();
}

/** 费率已在展示边界转成 number；此处只做 SVG 像素坐标换算。 */
export function fundingChartGeometry(
  values: readonly number[],
  width: number,
  height: number,
  padding = DEFAULT_PADDING,
): FundingChartGeometry {
  if (values.length === 0 || width <= 0 || height <= 0) {
    return { points: [], zeroY: height / 2 };
  }

  const plotValues = values.length === 1 ? [values[0], values[0]] : values;
  const minimum = Math.min(0, ...plotValues);
  const maximum = Math.max(0, ...plotValues);
  const range = maximum - minimum;
  const innerHeight = Math.max(0, height - padding * 2);
  const xStep = width / (plotValues.length - 1);
  const yForValue = (value: number) => {
    if (range === 0) return height / 2;
    return padding + ((maximum - value) / range) * innerHeight;
  };

  return {
    points: plotValues.map((value, index) => ({
      x: roundLayoutValue(index * xStep),
      y: roundLayoutValue(yForValue(value)),
    })),
    zeroY: roundLayoutValue(yForValue(0)),
  };
}
