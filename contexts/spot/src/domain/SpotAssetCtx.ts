/**
 * SpotAssetCtx — 单个 spot 市场的实时上下文（spot domain 读模型 DTO）。
 * 字段语义对齐 HL `spotMetaAndAssetCtxs`。
 * coin 字段采用 universe name 格式（如 "HYPE/USDC"），与 classifyMarket 规则一致。
 */
export interface SpotAssetCtx {
  /** Universe name，如 "HYPE/USDC"。主键，与 SpotMarket.displayName 对应。 */
  readonly coin: string;
  readonly markPx: string;
  readonly prevDayPx: string;
  readonly dayNtlVlm: string;
  readonly midPx: string | null;
  readonly circulatingSupply: string;
}
