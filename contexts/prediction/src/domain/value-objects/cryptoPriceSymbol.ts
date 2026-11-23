/**
 * cryptoPriceSymbol — 展示 ticker（`BTC`）→ RTDS 行情 symbol（`btc/usd`）的映射（ADR-0065 Addendum 9）。
 *
 * 这是**平台中立的协议知识**（「RTDS 管 BTC 叫 `btc/usd`」），与 `cryptoTaxonomy` 的 Gamma tag 分类学
 * 正交：那边回答「这个 event 讲的是哪个币」，这里回答「那个币在行情频道里叫什么、有没有行情」。
 * React-free（domain 层铁律）。
 *
 * 🔴 **名册是实测的，不是推的。** 2026-07-21 逐个裸开 WS 订阅实测（探针
 * `.scratch/prediction-updown-chart/ws/`）：下列 7 个 symbol 均返回 59 点回填 + ~1Hz 增量；
 * **`mstr/usd` 订阅后只收到一个空帧、无回填无增量**——即 MSTR 的 updown 盘**没有行情可画**。
 * ⇒ 优雅退化（US 31）不是假想场景，是名册里就有的真实分支：认不出 → `null` → 壳不显现价、页面其余完整。
 *
 * ⚠️ 名册只在**被实测过**时增补。凭「Gamma 里有这个币的盘」推断行情频道也支持它，就是本域
 * 「凭印象 = 默认错误」的重演——MSTR 正是那个反例（有盘、无行情）。
 */

/** 实测支持的 ticker → RTDS symbol。key = `CRYPTO_ASSETS[].ticker` 的大写形态。 */
const RTDS_SYMBOL_BY_TICKER: Readonly<Record<string, string>> = {
  BTC: "btc/usd",
  ETH: "eth/usd",
  SOL: "sol/usd",
  XRP: "xrp/usd",
  DOGE: "doge/usd",
  HYPE: "hype/usd",
  BNB: "bnb/usd",
  // MSTR 蓄意缺席——实测无行情（见文件头）。别「补全」它。
};

/**
 * 展示 ticker → RTDS symbol；不支持 / 缺 ticker → `null`（壳据此优雅退化，US 31）。
 * 大小写不敏感（投影层给的是 `BTC`，但别让一个大小写差异静默变成「不支持」）。
 */
export function rtdsSymbolForTicker(ticker: string | null): string | null {
  if (ticker === null) return null;
  return RTDS_SYMBOL_BY_TICKER[ticker.toUpperCase()] ?? null;
}
