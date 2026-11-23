import {
  createJSONStorage,
  persist,
  type PersistStorage,
  type StateStorage,
} from "zustand/middleware";
import { createStore, type StoreApi } from "zustand/vanilla";

export interface LocalKeySetStorage {
  readonly getItem: StateStorage["getItem"];
  readonly setItem: StateStorage["setItem"];
  readonly removeItem: StateStorage["removeItem"];
}

export interface LocalKeySetState {
  readonly keys: readonly string[];
  readonly add: (key: string) => void;
  readonly remove: (key: string) => void;
  readonly toggle: (key: string) => void;
}

interface PersistedLocalKeySetState {
  readonly keys: readonly string[];
}

interface LocalKeySetPersistApi {
  readonly setOptions: (options: {
    readonly storage: PersistStorage<PersistedLocalKeySetState>;
  }) => void;
  readonly rehydrate: () => Promise<void> | void;
}

export type LocalKeySetStore = StoreApi<LocalKeySetState> & {
  readonly persist: LocalKeySetPersistApi;
};

const EMPTY_STORAGE: LocalKeySetStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

function jsonStorage(storage: LocalKeySetStorage): PersistStorage<PersistedLocalKeySetState> {
  const created = createJSONStorage<PersistedLocalKeySetState>(() => storage);
  if (created === undefined) throw new Error("local key set storage is unavailable");
  return created;
}

export function createLocalKeySetStore(storageKey: string): LocalKeySetStore {
  return createStore<LocalKeySetState>()(
    persist<LocalKeySetState, [], [], PersistedLocalKeySetState>(
      (set, get) => ({
        keys: [],
        add: (key) => {
          if (key === "" || get().keys.includes(key)) return;
          set((state) => ({ keys: [...state.keys, key] }));
        },
        remove: (key) => {
          set((state) => ({ keys: state.keys.filter((value) => value !== key) }));
        },
        toggle: (key) => {
          if (get().keys.includes(key)) get().remove(key);
          else get().add(key);
        },
      }),
      {
        name: storageKey,
        storage: jsonStorage(EMPTY_STORAGE),
        partialize: (state) => ({ keys: state.keys }),
        skipHydration: true,
      },
    ),
  );
}

/** 壳在启动期注入平台 storage，并等待本地收藏恢复完成。 */
export async function configureLocalKeySetStorage(
  store: LocalKeySetStore,
  storage: LocalKeySetStorage,
): Promise<void> {
  store.persist.setOptions({ storage: jsonStorage(storage) });
  await store.persist.rehydrate();
}
