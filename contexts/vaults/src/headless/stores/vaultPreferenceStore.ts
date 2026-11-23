import type { SetStateAction } from "react";

import { VAULT_PREFERENCE_STORAGE_KEYS } from "./vaultPreferenceKeys";

/** 壳启动时注入的同步字符串 storage，跨实例通知由平台适配器提供。 */
export interface VaultsPreferenceStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly subscribe?: (key: string, onChange: () => void) => () => void;
  /** 异步底座（mobile kv 预取）按本 context 的键清单预取；同步底座（localStorage）不实现。 */
  readonly preload?: (keys: readonly string[]) => void;
}

let storage: VaultsPreferenceStorage | undefined;
const resetPreferences = new Set<() => void>();

function isUpdater<T>(next: SetStateAction<T>): next is (current: T) => T {
  return typeof next === "function";
}

/** 三档 Vaults 偏好共用 storage / 会话退化契约，snapshot 只在原始存储值变化时解码。 */
export function createVaultPreference<T>(
  key: string,
  fallback: T,
  decode: (raw: string | null) => T,
  encode: (value: T) => string,
) {
  const listeners = new Set<() => void>();
  let value = fallback;
  let raw: string | null | undefined;
  let unavailable = false;

  function notify(): void {
    for (const listener of listeners) listener();
  }

  function read(): T {
    if (storage === undefined || unavailable) return value;
    try {
      const stored = storage.getItem(key);
      if (stored !== raw) {
        raw = stored;
        value = decode(stored);
      }
    } catch {
      // 本会话保留最后选择，避免写失败后被旧持久化值覆盖。
      unavailable = true;
    }
    return value;
  }

  function set(next: SetStateAction<T>): void {
    value = isUpdater(next) ? next(read()) : next;
    raw = encode(value);
    try {
      storage?.setItem(key, raw);
    } catch {
      unavailable = true;
    }
    notify();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    let unsubscribeStorage: (() => void) | undefined;
    try {
      unsubscribeStorage = storage?.subscribe?.(key, listener);
    } catch {
      unavailable = true;
    }
    return () => {
      listeners.delete(listener);
      try {
        unsubscribeStorage?.();
      } catch {
        // 平台 storage 的清理失败不能阻断路由离开。
        unavailable = true;
      }
    };
  }

  resetPreferences.add(() => {
    value = fallback;
    raw = undefined;
    unavailable = false;
    notify();
  });
  return { read, set, subscribe };
}

/**
 * 壳在启动期注入平台 storage，所有偏好重读；未注入时保留本会话内选择。
 * 键名不出 context：注入时把键清单交给底座的 `preload`，壳的预取底座按此预取。
 */
export function bindVaultsPreferenceStorage(next: VaultsPreferenceStorage | undefined): void {
  storage = next;
  next?.preload?.(VAULT_PREFERENCE_STORAGE_KEYS);
  for (const reset of resetPreferences) reset();
}
