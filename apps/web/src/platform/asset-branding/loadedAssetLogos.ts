const loadedAssetLogoUrls = new Set<string>();

export function isAssetLogoLoaded(url: string): boolean {
  return loadedAssetLogoUrls.has(url);
}

export function markAssetLogoLoaded(url: string): void {
  loadedAssetLogoUrls.add(url);
}
