import { createJSONStorage, type PersistStorage } from "zustand/middleware";

/** 壳注入的设备字符串 storage；兼容 Web Storage 与 React Native AsyncStorage。 */
export interface FundsDeviceStorage {
  readonly getItem: (name: string) => string | null | Promise<string | null>;
  readonly setItem: (name: string, value: string) => void | Promise<void>;
  readonly removeItem: (name: string) => void | Promise<void>;
}

const memoryStorage: FundsDeviceStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

function recoverStorageResult<T>(
  operation: "read" | "write" | "remove",
  result: T | Promise<T>,
  fallback: T,
): T | Promise<T> {
  if (!(result instanceof Promise)) return result;
  return result.catch((error: unknown) => {
    console.error(`[funds] device storage ${operation} failed; using memory state:`, error);
    return fallback;
  });
}

function resilientStorage(storage: FundsDeviceStorage): FundsDeviceStorage {
  return {
    getItem: (name) => {
      try {
        return recoverStorageResult("read", storage.getItem(name), null);
      } catch (error) {
        console.error("[funds] device storage read failed; using memory state:", error);
        return null;
      }
    },
    setItem: (name, value) => {
      try {
        return recoverStorageResult("write", storage.setItem(name, value), undefined);
      } catch (error) {
        console.error("[funds] device storage write failed; using memory state:", error);
      }
    },
    removeItem: (name) => {
      try {
        return recoverStorageResult("remove", storage.removeItem(name), undefined);
      } catch (error) {
        console.error("[funds] device storage remove failed; using memory state:", error);
      }
    },
  };
}

/** storage 失败降级为内存态，不阻断充值。 */
export function createFundsJSONStorage<T>(
  storage: FundsDeviceStorage = memoryStorage,
): PersistStorage<T> {
  const created = createJSONStorage<T>(() => resilientStorage(storage));
  if (created === undefined) throw new Error("funds device storage is unavailable");
  return created;
}
