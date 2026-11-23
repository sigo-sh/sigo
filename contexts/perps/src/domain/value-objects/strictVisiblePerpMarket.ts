/**
 * Strict 可见永续市场（ADR-0143，CONTEXT.md「Strict 可见永续市场」）。
 *
 * 镜像 HL 官方前端判据（2026-09-24 mainnet / testnet bundle 反编译）：
 * `isHip3 && chain === "Mainnet" && !meta.universe[i].isDelisted`，主 DEX 恒可见。
 * testnet 上 Strict 隐藏全部 HIP-3 是官方硬编码的网络差异，不是数据差异。
 * 官方另有一个两网皆为空的 allowlist，不镜像。
 */
import type { Network } from "@sigla/shared-kernel";

interface StrictVisibilityMember {
  /** `null` = validator 主 dex。 */
  readonly perpDex: string | null;
  readonly isDelisted: boolean;
}

/**
 * 该 perp 在 Strict 模式下是否可见。
 *
 * 下架 HIP-3 已在 repository 层丢弃，这里仍判 `!isDelisted`：完整镜像官方判据，不依赖上游过滤的巧合。
 */
export function isStrictVisiblePerpMarket(
  market: StrictVisibilityMember,
  network: Network,
): boolean {
  if (market.perpDex === null) return true;
  return network === "mainnet" && !market.isDelisted;
}
