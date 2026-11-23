export type AssetLogoNetwork = "mainnet" | "testnet";
export type AssetLogoKind = "perp" | "hip3" | "spot";

export interface AssetLogoIdentity {
  readonly network: AssetLogoNetwork;
  readonly kind: AssetLogoKind;
  readonly protocolIdentity: string;
}

export function perpAssetLogoIdentity(network: AssetLogoNetwork, coin: string): AssetLogoIdentity {
  return {
    network,
    kind: coin.includes(":") ? "hip3" : "perp",
    protocolIdentity: coin,
  };
}

export function spotAssetLogoIdentity(
  network: AssetLogoNetwork,
  tokenId: string,
): AssetLogoIdentity {
  return { network, kind: "spot", protocolIdentity: tokenId };
}

export function assetLogoIdentityKey(identity: AssetLogoIdentity): string {
  return `${identity.network}:${identity.kind}:${identity.protocolIdentity}`;
}

export function parseAssetLogoIdentityKey(key: string): AssetLogoIdentity | null {
  const firstSeparator = key.indexOf(":");
  const secondSeparator = key.indexOf(":", firstSeparator + 1);
  if (firstSeparator < 1 || secondSeparator < 1 || secondSeparator === key.length - 1) return null;

  const network = key.slice(0, firstSeparator);
  const kind = key.slice(firstSeparator + 1, secondSeparator);
  const protocolIdentity = key.slice(secondSeparator + 1);
  if (network !== "mainnet" && network !== "testnet") return null;
  if (kind !== "perp" && kind !== "hip3" && kind !== "spot") return null;
  if (kind === "hip3" && !protocolIdentity.includes(":")) return null;
  if (kind !== "hip3" && protocolIdentity.includes(":")) return null;
  return { network, kind, protocolIdentity };
}
