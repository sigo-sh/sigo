import BigNumber from "bignumber.js";

// BigNumber 上的自然对数、指数与实数次幂（回测报告的几何年化收益用，SIGLA-1875）。bignumber.js 只有整数次幂与开方；
// 金融数值不许经 Number 中转（coding-standards「金融算术」），这里用开方 / 折半做区间缩减 + 收敛级数实现，内部用 60 位
// 有效数字，结果对到小数点后 20 位以上。
// - ln(x)：反复开方把 x 压到 1 附近（ln x = 2^k · ln x^(1/2^k)），再用 ln y = 2·artanh((y − 1) / (y + 1)) 的级数。
// - exp(z)：把 z 折半到很小（e^z = (e^(z / 2^m))^(2^m)），泰勒级数后再平方 m 次。

const Big = BigNumber.clone({ DECIMAL_PLACES: 60 });
const SIGNIFICANT = 60;
const NEAR_ONE = new Big("1e-4");
const EPSILON = new Big("1e-62");

export function ln(value: BigNumber): BigNumber {
  if (!value.isFinite() || value.lte(0)) throw new RangeError("ln is defined for positive values");
  let y = new Big(value);
  let doublings = 0;
  while (y.minus(1).abs().gt(NEAR_ONE)) {
    y = y.sqrt().precision(SIGNIFICANT);
    doublings += 1;
  }
  const t = y.minus(1).div(y.plus(1));
  const tSquared = t.times(t);
  let power = t;
  let sum = t;
  for (let n = 3; power.abs().gt(EPSILON); n += 2) {
    power = power.times(tSquared).precision(SIGNIFICANT);
    sum = sum.plus(power.div(n));
  }
  return new BigNumber(sum.times(2).times(new Big(2).pow(doublings)).precision(SIGNIFICANT));
}

export function exp(value: BigNumber): BigNumber {
  let z = new Big(value);
  let halvings = 0;
  while (z.abs().gt(NEAR_ONE)) {
    z = z.div(2);
    halvings += 1;
  }
  let term = new Big(1);
  let sum = new Big(1);
  for (let n = 1; term.abs().gt(EPSILON); n += 1) {
    term = term.times(z).div(n).precision(SIGNIFICANT);
    sum = sum.plus(term);
  }
  for (let index = 0; index < halvings; index += 1) {
    sum = sum.times(sum).precision(SIGNIFICANT);
  }
  return new BigNumber(sum);
}

/** 实数次幂 `base^exponent`（`base` > 0）。 */
export function pow(base: BigNumber, exponent: BigNumber): BigNumber {
  return exp(ln(base).times(exponent));
}
