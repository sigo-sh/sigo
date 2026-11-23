import {
  perpAssetLogoIdentity,
  spotAssetLogoIdentity,
  type AssetLogoIdentity,
} from "@sigla/asset-branding";
import type { MarketLogo } from "@sigla/market-selector";

import { platformRuntime } from "@/boot/platformRuntime";

export function currentPerpAssetLogoIdentity(coin: string) {
  return perpAssetLogoIdentity(platformRuntime.network.getCurrentNetwork(), coin);
}

export function currentSpotAssetLogoIdentity(tokenId: string) {
  return spotAssetLogoIdentity(platformRuntime.network.getCurrentNetwork(), tokenId);
}

/** Market Identity 的 logo 标识 → branding 查询键 + 字母头像兜底；outcome / 未解析 → `null`（不画 logo）。 */
export function currentMarketLogo(
  logo: MarketLogo | null,
): { readonly identity: AssetLogoIdentity; readonly fallbackSymbol: string } | null {
  switch (logo?.kind) {
    case "perp":
      return { identity: currentPerpAssetLogoIdentity(logo.coin), fallbackSymbol: logo.coin };
    case "spot":
      return { identity: currentSpotAssetLogoIdentity(logo.tokenId), fallbackSymbol: logo.symbol };
    default:
      return null;
  }
}
