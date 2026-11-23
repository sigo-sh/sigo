/**
 * HIP-3（builder-deployed）perp DEX 的领域规则：wire asset id 与 pre-launch 判据。
 *
 * 判官是 HL 官方文档与官方前端行为，不是我们的推断：
 * - asset id 公式 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids
 * - pre-launch 判据镜像官方前端（2026-08-29 反编译实测，见 ADR-0107）
 */
import type { PerpMarket } from "./PerpMarket";

/** HL builder-deployed perps 的 asset id 基数与步长（官方文档定义，勿改）。 */
const BUILDER_DEX_ASSET_BASE = 100_000;
const BUILDER_DEX_ASSET_STRIDE = 10_000;

/**
 * HL 下单 action 的 `a` 字段值。
 *
 * 主 DEX（`perpDexIndex === 0`）直接用 meta 下标；builder-deployed DEX 走
 * `100000 + perpDexIndex * 10000 + indexInDexMeta`（官方文档例：testnet `test:ABC`
 * 的 perpDexIndex=1、indexInMeta=0 ⇒ 110000）。
 */
export function hlAssetId(perpDexIndex: number, indexInDexMeta: number): number {
  if (perpDexIndex === 0) return indexInDexMeta;
  return BUILDER_DEX_ASSET_BASE + perpDexIndex * BUILDER_DEX_ASSET_STRIDE + indexInDexMeta;
}

/**
 * HL 官方前端的 pre-launch 市场判据（三条与关系，缺一不可）：
 * 1. 不是 `CASHCAT`——官方硬编码的单点排除，与规则无关，照抄
 * 2. 属于主 DEX（HIP-3 市场永远不算 pre-launch）
 * 3. `marginMode === "strictIsolated"`
 */
export function isPreLaunchMarket(market: PerpMarket): boolean {
  if (market.coin === "CASHCAT") return false;
  if (market.perpDex !== null) return false;
  return market.marginMode === "strictIsolated";
}
