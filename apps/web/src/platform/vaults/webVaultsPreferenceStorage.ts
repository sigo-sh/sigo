import type { VaultsPreferenceStorage } from "@sigla/vaults";

/** web 壳的 vault 偏好 storage：localStorage，跨标签改写经 `storage` 事件通知消费方重读。 */
export const webVaultsPreferenceStorage: VaultsPreferenceStorage = {
  getItem: (key) => globalThis.localStorage.getItem(key),
  setItem: (key, value) => globalThis.localStorage.setItem(key, value),
  subscribe: (key, onChange) => {
    function handleStorage(event: StorageEvent): void {
      if (event.key === key) onChange();
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  },
};
