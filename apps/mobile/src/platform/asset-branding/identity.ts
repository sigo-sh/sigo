import { perpAssetLogoIdentity, spotAssetLogoIdentity } from "@sigla/asset-branding";

import { platformRuntime } from "../../boot/platformRuntime";

export function currentPerpAssetLogoIdentity(coin: string) {
  return perpAssetLogoIdentity(platformRuntime.network.getCurrentNetwork(), coin);
}

export function currentSpotAssetLogoIdentity(tokenId: string) {
  return spotAssetLogoIdentity(platformRuntime.network.getCurrentNetwork(), tokenId);
}
