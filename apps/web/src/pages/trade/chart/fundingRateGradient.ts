import type BigNumber from "bignumber.js";

import { ratioToPercent } from "@sigla/shared-kernel";

export function fundingRateGradientOffset(fundingRates: ReadonlyArray<BigNumber>): string {
  const first = fundingRates[0];
  if (first === undefined) return "100%";

  const min = fundingRates.reduce(
    (current, fundingRate) => (fundingRate.lt(current) ? fundingRate : current),
    first,
  );
  const max = fundingRates.reduce(
    (current, fundingRate) => (fundingRate.gt(current) ? fundingRate : current),
    first,
  );

  if (min.gte(0)) return "100%";
  if (max.lte(0)) return "0%";
  // eslint-disable-next-line quote-format-gate/no-raw-percent-display, quote-format-gate/no-bare-tofixed-display -- SVG gradient stop offset 是 CSS 百分比，必须保持 canonical 小数点
  return `${ratioToPercent(max.dividedBy(max.minus(min))).toFixed()}%`;
}
