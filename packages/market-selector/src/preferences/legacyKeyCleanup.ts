/**
 * 旧选择器偏好 key 的一次性清理（spec §8）。旧值不做映射，直接删除。
 *
 * 🗑️ 删除条件：web 与 mobile 的新选择器（SIGLA-851 / 852）上线满一个版本周期后，
 * 由 SIGLA-854 删除本文件及 `preferencesStorage.ts` 里唯一的调用点。
 */
import { isPromiseLike, type MarketSelectorStorage, type MaybePromise } from "../storage";

/** `@sigla/trade-settings` 时代的 7 个 key（旧 10 tab 选择器）。 */
export const LEGACY_MARKET_SELECTOR_STORAGE_KEYS = [
  "hl-market-selector-v3",
  "hyperliquid.spot_strict_mode",
  "hyperliquid.quote_selector.tab",
  "hyperliquid.crypto_selector.tab",
  "hyperliquid.tradfi_selector.tab",
  "hyperliquid.hip3_selector.tab",
  "hyperliquid.predict_selector.tab",
] as const;

function removeQuietly(storage: MarketSelectorStorage, key: string): MaybePromise<void> {
  try {
    const result = storage.removeItem(key);
    return isPromiseLike<void>(result) ? Promise.resolve(result).catch(() => undefined) : undefined;
  } catch {
    return undefined;
  }
}

/** 逐个 `removeItem`；失败静默（下次首次加载会再试），不阻塞偏好恢复。 */
export function removeLegacyMarketSelectorKeys(storage: MarketSelectorStorage): MaybePromise<void> {
  const pending = LEGACY_MARKET_SELECTOR_STORAGE_KEYS.map((key) =>
    removeQuietly(storage, key),
  ).filter(isPromiseLike);
  return pending.length === 0
    ? undefined
    : Promise.all(pending.map((operation) => Promise.resolve(operation))).then(() => undefined);
}
