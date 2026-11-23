/**
 * mapSupportedAsset — `/supported-assets` DTO → domain `SupportedAsset` 的防腐边界 mapper（ACL）。
 *
 * React-free（infrastructure 层铁律）。
 */
import { SupportedAsset } from "../../domain/entities/SupportedAsset";
import type { SupportedAssetDto } from "./bridgeDto";

/**
 * 单行映射；**缺 identity（chainId / symbol）或缺最小额 → null**（该行丢弃，由调用方过滤）。
 *
 * ⚠️ `minCheckoutUsd` **缺失即丢弃、不兜底 0**：这一栏是「打少了钱不会被处理」的门槛，
 * 兜底成 0 等于告诉用户「多少都行」——那正是让人打一笔进不去的钱的方式。
 * 宁可少列一个资产（还有 219 个），也不列一个门槛不明的。
 */
export function mapSupportedAsset(dto: SupportedAssetDto): SupportedAsset | null {
  const chainId = dto.chainId?.trim();
  const symbol = dto.token?.symbol?.trim();
  if (!chainId || !symbol) return null;
  if (typeof dto.minCheckoutUsd !== "number") return null;

  return new SupportedAsset({
    chainId,
    chainName: dto.chainName?.trim() || chainId,
    symbol,
    tokenName: dto.token?.name?.trim() || symbol,
    tokenAddress: dto.token?.address?.trim() ?? "",
    decimals: dto.token?.decimals ?? 18,
    minCheckoutUsd: dto.minCheckoutUsd,
  });
}
