import {
  assetLogoIdentityKey,
  parseAssetLogoIdentityKey,
  type AssetLogoIdentity,
} from "./identity";

export const ASSET_LOGO_ORIGIN = "https://assets.sigla.pro";
export const ASSET_LOGO_MANIFEST_URL = `${ASSET_LOGO_ORIGIN}/market-icons/v1/manifest.json`;

export interface AssetLogoAsset {
  readonly path: string;
  readonly sha256: string;
}

export interface AssetLogoManifest {
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly assets: Readonly<Record<string, AssetLogoAsset>>;
  readonly identities: Readonly<Record<string, string>>;
}

export type AssetLogoState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly url: string }
  | { readonly status: "missing" }
  | { readonly status: "error" };

const ASSET_PATH_PATTERN = /^\/market-icons\/v1\/assets\/[a-z0-9][a-z0-9-]*-[a-f0-9]{12}\.png$/;
const ASSET_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseAssetLogoManifest(value: unknown): AssetLogoManifest {
  if (!isRecord(value) || value["schemaVersion"] !== 1) {
    throw new Error("Asset logo manifest schemaVersion must be 1");
  }
  const generatedAt = value["generatedAt"];
  const rawAssets = value["assets"];
  const rawIdentities = value["identities"];
  if (typeof generatedAt !== "string" || Number.isNaN(Date.parse(generatedAt))) {
    throw new Error("Asset logo manifest generatedAt is invalid");
  }
  if (!isRecord(rawAssets) || !isRecord(rawIdentities)) {
    throw new Error("Asset logo manifest mappings are invalid");
  }

  const assets: Record<string, AssetLogoAsset> = {};
  for (const [assetLogoId, asset] of Object.entries(rawAssets)) {
    if (!ASSET_ID_PATTERN.test(assetLogoId) || !isRecord(asset)) {
      throw new Error(`Invalid asset logo id: ${assetLogoId}`);
    }
    if (
      typeof asset["path"] !== "string" ||
      !ASSET_PATH_PATTERN.test(asset["path"]) ||
      typeof asset["sha256"] !== "string" ||
      !SHA256_PATTERN.test(asset["sha256"])
    ) {
      throw new Error(`Invalid asset logo entry: ${assetLogoId}`);
    }
    assets[assetLogoId] = { path: asset["path"], sha256: asset["sha256"] };
  }

  const identities: Record<string, string> = {};
  for (const [identityKey, assetLogoId] of Object.entries(rawIdentities)) {
    if (
      parseAssetLogoIdentityKey(identityKey) === null ||
      typeof assetLogoId !== "string" ||
      assets[assetLogoId] === undefined
    ) {
      throw new Error(`Invalid asset logo identity: ${identityKey}`);
    }
    identities[identityKey] = assetLogoId;
  }

  return {
    schemaVersion: 1,
    generatedAt,
    assets,
    identities,
  };
}

export async function fetchAssetLogoManifest(
  fetcher: typeof fetch = fetch,
): Promise<AssetLogoManifest> {
  const response = await fetcher(ASSET_LOGO_MANIFEST_URL);
  if (!response.ok) throw new Error(`Asset logo manifest request failed: ${response.status}`);
  return parseAssetLogoManifest(await response.json());
}

export function resolveAssetLogoUrl(
  manifest: AssetLogoManifest | undefined,
  identity: AssetLogoIdentity | undefined,
): string | null {
  if (!manifest || !identity) return null;
  const assetLogoId = manifest.identities[assetLogoIdentityKey(identity)];
  if (!assetLogoId) return null;
  const asset = manifest.assets[assetLogoId];
  return asset ? new URL(asset.path, ASSET_LOGO_ORIGIN).toString() : null;
}

export function resolveAssetLogoState(
  manifest: AssetLogoManifest | undefined,
  identity: AssetLogoIdentity | undefined,
  hasManifestError: boolean,
): AssetLogoState {
  if (!identity) return { status: "missing" };
  if (!manifest) return hasManifestError ? { status: "error" } : { status: "loading" };
  const url = resolveAssetLogoUrl(manifest, identity);
  return url ? { status: "ready", url } : { status: "missing" };
}
