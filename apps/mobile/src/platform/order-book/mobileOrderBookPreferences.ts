import type { HlBookGroupingPreferenceStore } from "@sigla/shared-kernel";

import { kvStore } from "../storage/kvStore";

export interface MobileOrderBookPreferenceStorage {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
}

/** 把 shared-kernel 的 grouping preference seam 绑定到 `expo-sqlite/kv-store`。 */
export function createMobileOrderBookPreferences(
  storage: MobileOrderBookPreferenceStorage = kvStore,
): HlBookGroupingPreferenceStore {
  return {
    loadGrouping: (key) => storage.getItem(key),
    saveGrouping: (key, descriptorId) => storage.setItem(key, descriptorId),
  };
}
