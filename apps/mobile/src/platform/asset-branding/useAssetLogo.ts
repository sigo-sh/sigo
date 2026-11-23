import { queryOptions, useQuery } from "@tanstack/react-query";

import {
  fetchAssetLogoManifest,
  resolveAssetLogoState,
  type AssetLogoIdentity,
  type AssetLogoState,
} from "@sigla/asset-branding";

export type { AssetLogoIdentity };

export const assetLogoManifestQueryOptions = queryOptions({
  queryKey: ["asset-logo-manifest", 1],
  queryFn: () => fetchAssetLogoManifest(),
  staleTime: 5 * 60_000,
  gcTime: 24 * 60 * 60_000,
  retry: 1,
  refetchOnWindowFocus: false,
});

export function useAssetLogo(identity: AssetLogoIdentity | undefined): AssetLogoState {
  const manifest = useQuery({
    ...assetLogoManifestQueryOptions,
    enabled: identity !== undefined,
  });
  return resolveAssetLogoState(manifest.data, identity, manifest.isError);
}
