import type { LocalKeySetStorage, Network } from "@sigla/shared-kernel";

import { kvStore } from "../storage/kvStore";

export interface MobileStringStorage {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
  readonly removeItem: (key: string) => Promise<void>;
}

/** 把同一设备上的 testnet/mainnet 本地收藏物理分桶。 */
export function createScopedFavoritesStorage(
  network: Network,
  storage: MobileStringStorage = kvStore,
): LocalKeySetStorage {
  const prefix = `sigla:favorites:${network}:`;
  return {
    getItem: (key) => storage.getItem(`${prefix}${key}`),
    setItem: (key, value) => storage.setItem(`${prefix}${key}`, value),
    removeItem: (key) => storage.removeItem(`${prefix}${key}`),
  };
}
