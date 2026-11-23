// Worker 的交易机制门（ADR-0323 §1）：只收无 zustand 的纯叶子文件，一律指到定义文件、不经子目录 barrel。
/** TWAP 协议事实（ADR-0154 决策 1）：时长 [5, 10080] 分钟、总额 ≥ $100、子单估算（bot `hl__place_twap`，SIGLA-1838）。 */
export { TWAP_MAX_MINUTES, TWAP_MIN_MINUTES } from "./twap/twapRunningTime";
export { estimateTwapSuborders, TWAP_MIN_NOTIONAL } from "./twap/twapSchedule";
/** 已有持仓的 market TP/SL 固定 10% 滑点（与 App 持仓 TP/SL 同一口径，SIGLA-1837）。 */
export {
  POSITION_TPSL_MAX_SLIPPAGE_BPS,
  TRIGGER_MARKET_MAX_SLIPPAGE_BPS,
} from "./slippage/HyperliquidSlippagePolicy";
/** 市价单默认滑点上限与有效滑点率（perps `MarginService` 的市价可开额，经 perps `/server` 给 portfolio）。 */
export {
  DEFAULT_MAX_SLIPPAGE_BPS,
  effectiveMarketSlippageRate,
} from "./slippage/HyperliquidSlippagePolicy";
/** Chase 腿 cloid 解码（perps `Order` 读模型判 Chase 腿；`/server` 门后的订单实体经它，不拖根 barrel）。 */
export { decodeChaseCloid } from "./chase/chaseCloid";
/** HL 拒单原文 → 归一化 + 结构化原因（perps / spot / bot 写管线同一份分类；文案由 `./headless` 渲染）。 */
export { classifyReject, normalizeRejectMessage } from "./reject/orderRejectMessage";
export type { RejectReason } from "./reject/orderRejectMessage";
