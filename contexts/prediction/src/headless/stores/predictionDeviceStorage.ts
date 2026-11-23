import { createJSONStorage, type PersistStorage } from "zustand/middleware";

/** 壳注入的设备字符串 storage；兼容 Web Storage 与 React Native AsyncStorage。 */
export interface PredictionDeviceStorage {
  readonly getItem: (name: string) => string | null | Promise<string | null>;
  readonly setItem: (name: string, value: string) => void | Promise<void>;
  readonly removeItem: (name: string) => void | Promise<void>;
}

const memoryStorage: PredictionDeviceStorage = {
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
    console.error(`[prediction] device storage ${operation} failed; using memory state:`, error);
    return fallback;
  });
}

function resilientStorage(storage: PredictionDeviceStorage): PredictionDeviceStorage {
  return {
    getItem: (name) => {
      try {
        return recoverStorageResult("read", storage.getItem(name), null);
      } catch (error) {
        console.error("[prediction] device storage read failed; using memory state:", error);
        return null;
      }
    },
    setItem: (name, value) => {
      try {
        return recoverStorageResult("write", storage.setItem(name, value), undefined);
      } catch (error) {
        console.error("[prediction] device storage write failed; using memory state:", error);
      }
    },
    removeItem: (name) => {
      try {
        return recoverStorageResult("remove", storage.removeItem(name), undefined);
      } catch (error) {
        console.error("[prediction] device storage remove failed; using memory state:", error);
      }
    },
  };
}

/** 各领域 store 共用的持久化 adapter；wire schema 仍由各 store 自己声明。 */
export function createPredictionJSONStorage<T>(
  storage: PredictionDeviceStorage = memoryStorage,
): PersistStorage<T> {
  const created = createJSONStorage<T>(() => resilientStorage(storage));
  if (created === undefined) throw new Error("prediction device storage is unavailable");
  return created;
}
