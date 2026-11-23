/**
 * clobDto — Polymarket **CLOB** read 端的原始线格式（外部契约，仅 infrastructure 可见）。
 *
 * CLOB 与 Gamma 是不同 API 面（base URL 各异，findings/01 §3）；主键 = **token id**（clobTokenId）。
 * 实测 `/prices-history` 响应 `{ "history": [{ "t": <unix秒>, "p": <0..1 float> }] }`。
 * 判官 = docs.polymarket.com。
 *
 * ⚠️ **`p` = 裸盘口中价（raw midpoint），非成交价**——官方 schema 未定义语义，由 spike 实测坐实
 * （CONTEXT.md §`p` + `.scratch/prediction-probability-chart/FINDINGS-price-history-semantics.md`）。
 * 故 **WS 的 `observedProbability`（带 10¢ 守卫、宽价差退成交价）与 `p` 不是同一个量，禁止 append 拼接。**
 */
export interface PriceHistoryPointDto {
  /** unix 秒时间戳（wire 层可缺 → mapper 守卫）。 */
  readonly t?: number;
  /** 概率 ∈ 0..1（float；wire 层可缺 → mapper 兜底 0）。 */
  readonly p?: number;
}

export interface PricesHistoryDto {
  readonly history?: readonly PriceHistoryPointDto[] | null;
}

/**
 * `POST /batch-prices-history` 响应：`asset_id → 点数组` 的 map（官方 schema 用 `additionalProperties`）。
 * 判官 = <https://docs.polymarket.com/api-reference/markets/get-batch-prices-history.md>
 */
export interface BatchPricesHistoryDto {
  readonly history?: Readonly<Record<string, readonly PriceHistoryPointDto[] | null>> | null;
}

/**
 * `GET /tick-size?token_id=…` 响应：`{ "minimum_tick_size": 0.01 }`。
 *
 * ⚠️ 值是 **per-market 运行时事实、不是枚举**：官方 SDK 的 `TickSize` 联合类型只列
 * `0.1|0.01|0.001|0.0001`，但官方 market-makers 文档同时写明 World Cup to-advance / moneyline /
 * spreads / totals 用 `0.0025` tick——故这里收 `number`、不收字面量联合，由 domain 侧按运行时值算网格。
 * 见 https://docs.polymarket.com/api-reference/market-data/get-tick-size
 */
export interface TickSizeDto {
  readonly minimum_tick_size?: number | string | null;
}
