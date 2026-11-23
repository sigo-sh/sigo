/**
 * Perps 单值偏好的通用 storage 工厂（SIGLA-1368，照搬 `contexts/vaults` 的
 * `createVaultPreference` 同一套契约）：壳在启动期注入同步字符串 storage，未注入或写失败时
 * 退化为本会话内存态，不阻断交互。
 */
import type { SetStateAction } from "react";

export interface PerpsPreferenceStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly subscribe?: (key: string, onChange: () => void) => () => void;
  /** 可选：注入时按键清单调用，壳的异步预取底座据此预取（键名不出 context，SIGLA-1323）。 */
  readonly preload?: (keys: readonly string[]) => void;
}

let storage: PerpsPreferenceStorage | undefined;
const resetPreferences = new Set<() => void>();

function isUpdater<T>(next: SetStateAction<T>): next is (current: T) => T {
  return typeof next === "function";
}

export function createPerpsPreference<T>(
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

/** 壳在启动期注入平台 storage，所有偏好重读；未注入时保留本会话内选择。 */
export function configurePerpsPreferenceStorage(next: PerpsPreferenceStorage | undefined): void {
  storage = next;
  for (const reset of resetPreferences) reset();
}
