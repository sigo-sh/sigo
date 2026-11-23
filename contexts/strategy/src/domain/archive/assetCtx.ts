/** HL 原始十进制字段。premium 缺报价时可以为 null。 */
export type AssetCtxValues = readonly [
  openInterest: string,
  markPx: string,
  oraclePx: string,
  premium: string | null,
  dayNtlVlm: string,
];

export type AssetCtxSample = readonly [minute: number, ...AssetCtxValues];
export type CoinAssetCtx = readonly [coin: string, ...AssetCtxValues];

export const ASSET_CTX_MINUTE_MS = 60_000;

export function assetCtxMinuteStart(at: number): number {
  return at - (at % ASSET_CTX_MINUTE_MS);
}

/** 取最近窗口内最长的缺采时段。只检查已结束的 UTC 分钟。 */
export function longestMissingAssetCtxRun(
  from: number,
  to: number,
  minutes: readonly number[],
): number {
  let longest = 0;
  let expected = from;
  for (const minute of minutes) {
    longest = Math.max(longest, minute - expected);
    expected = minute + ASSET_CTX_MINUTE_MS;
  }
  return Math.max(longest, to - expected);
}
