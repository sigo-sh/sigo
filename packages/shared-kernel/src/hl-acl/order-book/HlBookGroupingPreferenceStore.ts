import type { StorageLike } from "../../network/NetworkConfig";
import type { HlBookGroupingPreferenceStore } from "./HlOrderBook";

function resolveStorage(): StorageLike | null {
  const candidate = globalThis as { localStorage?: StorageLike };
  return candidate.localStorage ?? null;
}

/** 平台生产 adapter；storage 不可用时保留 session memory，不反向影响 live grouping。 */
export function createHlBookGroupingPreferenceStore(
  storage: StorageLike | null = resolveStorage(),
): HlBookGroupingPreferenceStore {
  const session = new Map<string, string>();
  return {
    loadGrouping: (key) => {
      const sessionValue = session.get(key);
      if (sessionValue !== undefined) return Promise.resolve(sessionValue);
      try {
        return Promise.resolve(storage?.getItem(key) ?? null);
      } catch {
        return Promise.resolve(null);
      }
    },
    saveGrouping: (key, descriptorId) => {
      session.set(key, descriptorId);
      try {
        storage?.setItem(key, descriptorId);
      } catch {
        // live state 已生效；持久化失败只降级到本次 session。
      }
      return Promise.resolve();
    },
  };
}
