// `@sigla/spot/contract`：现货行情辅助读聚合（`/api/market/v1`）的线上形状（ADR-0319 §1）。
// 只许 import `zod`、`@sigla/contract-kit` 与其它 context 的 `/contract`（ESLint `contract-boundary`）。
export { MARKET_API_BASE, spotMarketCapsEndpoint } from "./marketCaps";
