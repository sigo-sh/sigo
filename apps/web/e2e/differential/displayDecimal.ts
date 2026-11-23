import BigNumber from "bignumber.js";

export function normalizeDecimal(value: BigNumber.Value): string {
  const decimal = new BigNumber(value);
  if (!decimal.isFinite()) throw new Error(`无法归一化非有限金融数值：${String(value)}`);
  return decimal.toFixed();
}

export function parseDisplayDecimal(value: string): BigNumber {
  const trimmed = value.trim();
  const compactMatch = trimmed.match(/^([$+−-]?)([\d,.]+)\s*([KMB])?%?$/i);
  if (!compactMatch) throw new Error(`无法解析行情展示值：${value}`);

  const signToken = compactMatch[1] ?? "";
  const numericToken = compactMatch[2]?.replaceAll(",", "") ?? "";
  const suffix = compactMatch[3]?.toUpperCase();
  const sign = signToken === "-" || signToken === "−" ? "-" : "";
  const decimal = new BigNumber(`${sign}${numericToken}`);
  if (!decimal.isFinite()) throw new Error(`无法解析行情展示值：${value}`);

  const multiplier =
    suffix === "B"
      ? new BigNumber(1_000_000_000)
      : suffix === "M"
        ? new BigNumber(1_000_000)
        : suffix === "K"
          ? new BigNumber(1_000)
          : new BigNumber(1);
  return decimal.multipliedBy(multiplier);
}

export function normalizeDisplayDecimal(value: string): string {
  return normalizeDecimal(parseDisplayDecimal(value));
}
