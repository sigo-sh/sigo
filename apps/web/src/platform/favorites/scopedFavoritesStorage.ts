import type { LocalKeySetStorage, Network } from "@sigla/shared-kernel";

export interface WebStringStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
}

/** 把同一 origin 上的 testnet/mainnet 本地收藏物理分桶。 */
export function createScopedFavoritesStorage(
  network: Network,
  storage: WebStringStorage = globalThis.localStorage,
): LocalKeySetStorage {
  const prefix = `sigla:favorites:${network}:`;
  return {
    getItem: (key) => storage.getItem(`${prefix}${key}`),
    setItem: (key, value) => storage.setItem(`${prefix}${key}`, value),
    removeItem: (key) => storage.removeItem(`${prefix}${key}`),
  };
}
