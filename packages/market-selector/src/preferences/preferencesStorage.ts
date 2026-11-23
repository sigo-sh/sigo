/**
 * 偏好持久化：单 key `sigla.market-selector.v1`（spec §8）。读失败 / 坏 JSON / 非法 schema 一律回首次默认，
 * 读写失败都不向调用方抛出。
 */
import { isPromiseLike, type MarketSelectorStorage, type MaybePromise } from "../storage";
import { removeLegacyMarketSelectorKeys } from "./legacyKeyCleanup";
import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  normalizeMarketSelectorPreferences,
  serializeMarketSelectorPreferences,
  type MarketSelectorPreferences,
} from "./preferencesSchema";

export const MARKET_SELECTOR_STORAGE_KEY = "sigla.market-selector.v1";

export interface MarketSelectorPreferencePersistence {
  readonly load: () => MaybePromise<MarketSelectorPreferences>;
  readonly save: (preferences: MarketSelectorPreferences) => MaybePromise<void>;
}

function reportStorageFailure(operation: "read" | "write", error: unknown): void {
  console.error(
    `[market-selector] storage ${operation} failed for ${MARKET_SELECTOR_STORAGE_KEY}; using memory state:`,
    error,
  );
}

function decode(value: string | null): MarketSelectorPreferences {
  if (value === null) return DEFAULT_MARKET_SELECTOR_PREFERENCES;
  try {
    return normalizeMarketSelectorPreferences(JSON.parse(value));
  } catch {
    return DEFAULT_MARKET_SELECTOR_PREFERENCES;
  }
}

/**
 * 新 key 还不存在 = 本设备首次加载新选择器：顺手清掉 7 个旧 key。
 * 清理与读取并行，不等待清理完成。
 */
function decodeAndCleanUpLegacyKeys(
  storage: MarketSelectorStorage,
  value: string | null,
): MarketSelectorPreferences {
  if (value === null) void removeLegacyMarketSelectorKeys(storage);
  return decode(value);
}

function readRoot(storage: MarketSelectorStorage): MaybePromise<MarketSelectorPreferences> {
  try {
    const result = storage.getItem(MARKET_SELECTOR_STORAGE_KEY);
    return isPromiseLike<string | null>(result)
      ? Promise.resolve(result).then(
          (value) => decodeAndCleanUpLegacyKeys(storage, value),
          (error: unknown) => {
            reportStorageFailure("read", error);
            return DEFAULT_MARKET_SELECTOR_PREFERENCES;
          },
        )
      : decodeAndCleanUpLegacyKeys(storage, result);
  } catch (error) {
    reportStorageFailure("read", error);
    return DEFAULT_MARKET_SELECTOR_PREFERENCES;
  }
}

function writeRoot(
  storage: MarketSelectorStorage,
  preferences: MarketSelectorPreferences,
): MaybePromise<void> {
  try {
    const result = storage.setItem(
      MARKET_SELECTOR_STORAGE_KEY,
      serializeMarketSelectorPreferences(preferences),
    );
    return isPromiseLike<void>(result)
      ? Promise.resolve(result).catch((error: unknown) => {
          reportStorageFailure("write", error);
        })
      : undefined;
  } catch (error) {
    reportStorageFailure("write", error);
    return undefined;
  }
}

export function createMarketSelectorPreferencePersistence(
  storage: MarketSelectorStorage,
): MarketSelectorPreferencePersistence {
  return {
    load: () => readRoot(storage),
    save: (preferences) => writeRoot(storage, preferences),
  };
}
