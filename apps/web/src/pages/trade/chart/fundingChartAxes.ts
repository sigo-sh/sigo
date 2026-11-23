import BigNumber from "bignumber.js";

import { ratioToPercent, withThousands } from "@sigla/shared-kernel";

function getNiceStepFactor(normalizedStep: BigNumber): BigNumber {
  if (normalizedStep.lte(1)) return new BigNumber(1);
  if (normalizedStep.lte(2)) return new BigNumber(2);
  if (normalizedStep.lte(5)) return new BigNumber(5);
  return new BigNumber(10);
}

export interface FundingAxisScale {
  readonly domain: [number, number];
  readonly ticks: number[];
  readonly step: BigNumber;
}

export function formatFundingAxisDate(value: unknown): string {
  const date = new Date(Number(value));
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}`;
}

export function formatFundingAxisPercent(value: unknown, step: unknown): string {
  const percent = new BigNumber(String(value));
  if (percent.isZero()) return `${withThousands("0.00")}%`;

  const tickStep = new BigNumber(String(step));
  const decimalPlaces = Math.max(2, tickStep.decimalPlaces() ?? 0);
  return `${withThousands(percent.toFixed(decimalPlaces))}%`;
}

function getFundingExtrema(values: ReadonlyArray<string>) {
  const amounts = values.map((value) => new BigNumber(value));
  return {
    positive: BigNumber.maximum(...amounts, 0),
    negative: BigNumber.minimum(...amounts, 0).negated(),
  };
}

function createFundingAxisScale(
  { positive, negative }: ReturnType<typeof getFundingExtrema>,
  ratio: BigNumber,
): FundingAxisScale {
  let axisMinimum: BigNumber;
  let axisMaximum: BigNumber;
  if (!ratio.isFinite()) {
    axisMinimum = new BigNumber(0);
    axisMaximum = positive.isZero() ? new BigNumber(100) : positive.times("1.05");
  } else if (ratio.isZero()) {
    axisMinimum = negative.isZero() ? new BigNumber(-100) : negative.times("-1.05");
    axisMaximum = new BigNumber(0);
  } else {
    const extent = BigNumber.maximum(positive, negative.times(ratio));
    // rows 已转成百分比；官方小数单位的全零兜底也需 ×100。
    axisMaximum = (extent.isZero() ? ratioToPercent(ratio.dividedBy(ratio.plus(1))) : extent).times(
      "1.05",
    );
    axisMinimum = axisMaximum.dividedBy(ratio).negated();
  }

  const rawStep = axisMaximum.minus(axisMinimum).dividedBy(5);
  const magnitude = new BigNumber(10).pow(rawStep.e ?? 0);
  const step = getNiceStepFactor(rawStep.dividedBy(magnitude)).times(magnitude);
  const tolerance = step.times("1e-9");
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- 图表域内首个刻度，无量纲几何
  const firstTick = axisMinimum.minus(tolerance).dividedBy(step).integerValue(BigNumber.ROUND_CEIL);
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- 图表域内末个刻度，无量纲几何
  const lastTick = axisMaximum.plus(tolerance).dividedBy(step).integerValue(BigNumber.ROUND_FLOOR);
  const ticks: number[] = [];
  // Recharts 只接受 number；金融刻度先用 BigNumber 算完，再在渲染边界投影。
  for (let tick = firstTick; tick.lte(lastTick); tick = tick.plus(1)) {
    ticks.push(tick.isZero() ? 0 : tick.times(step).toNumber());
  }
  return { domain: [axisMinimum.toNumber(), axisMaximum.toNumber()], ticks, step };
}

export function getFundingAxisScale(
  fundingValues: ReadonlyArray<string>,
  cumulativeValues: ReadonlyArray<string>,
): { fundingAxisScale: FundingAxisScale; cumulativeAxisScale: FundingAxisScale } {
  const fundingExtrema = getFundingExtrema(fundingValues);
  const ratio =
    fundingExtrema.positive.isZero() && fundingExtrema.negative.isZero()
      ? new BigNumber(1)
      : fundingExtrema.positive.dividedBy(fundingExtrema.negative);
  return {
    fundingAxisScale: createFundingAxisScale(fundingExtrema, ratio),
    cumulativeAxisScale: createFundingAxisScale(getFundingExtrema(cumulativeValues), ratio),
  };
}

export function selectFundingXAxisTicks(timestamps: ReadonlyArray<number>): number[] {
  if (timestamps.length === 0) return [];

  const firstTimestamp = Math.min(...timestamps);
  const lastTimestamp = Math.max(...timestamps);
  const date = new Date(firstTimestamp);
  date.setHours(0, 0, 0, 0);
  if (date.getTime() < firstTimestamp) date.setDate(date.getDate() + 1);

  const ticks: number[] = [];
  // 按本地日历推进，DST 日的午夜间隔可能为 23 或 25 小时。
  while (date.getTime() <= lastTimestamp) {
    ticks.push(date.getTime());
    date.setDate(date.getDate() + 1);
  }
  return ticks;
}
