/**
 * AssetCtx — 单个 perp 市场的实时上下文（perps domain 读模型）。
 * 字段语义对齐 HL `metaAndAssetCtxs` / `activeAssetCtx`。从 trade-core 迁入（P2 读迁移）。
 */
/** Perp 静态注解（HL `perpConciseAnnotations`）：分类 + 前端展示名。供 SymbolSelector 分类/标签。 */
export interface PerpAnnotation {
  readonly coin: string;
  readonly category: string;
  readonly displayName?: string;
  /**
   * HL 自带的搜索别名（`xyz:NVDA` → `["nvidia","ai"]`）。官方 CoinSelector 的搜索判据是
   * 「base symbol + annotation keywords」，缺了它 `nvidia` / `tesla` / `nasdaq` 一个都搜不到。
   * 缺省即没有别名——不要伪造，也不要拿 displayName 顶。
   */
  readonly keywords?: ReadonlyArray<string>;
}

export interface AssetCtx {
  /** 24h 名义成交量（USDC 计价）。 */
  readonly dayNtlVlm: string;
  /**
   * 24h 币本位成交量（base coin 计价）。HL 一等字段，REST `metaAndAssetCtxs` 与 WS
   * `activeAssetCtx` 都在推——但官方 WS 类型块漏写了它（同批漏的还有 premium / impactPxs），
   * 故这里按可选声明，缺失时消费方走「不可用」而不是把它当 0。
   * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals
   */
  readonly dayBaseVlm?: string;
  /** Funding rate（per hour；× 8 = 8h 资费）。 */
  readonly funding: string;
  /** 全市场未平仓合约量（base coin 计价）。 */
  readonly openInterest: string;
  /** 24h 前收盘价。 */
  readonly prevDayPx: string;
  readonly markPx: string;
  /** 中间价；新上 / 无流动性 coin 可能为 null。 */
  readonly midPx: string | null;
  readonly oraclePx: string;
  /** Premium（mark - oracle 派生量），可能为 null。 */
  readonly premium: string | null;
}
