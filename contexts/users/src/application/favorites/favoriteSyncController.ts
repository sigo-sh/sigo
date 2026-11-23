import type {
  FavoriteChange,
  FavoriteMarketType,
  UserFavorite,
} from "../../domain/favorites/favorites.types";
import {
  favoriteIdentityKey,
  favoriteItemKey,
  type FavoriteCache,
  type FavoriteIdentity,
  type FavoriteSyncApi,
  type FavoriteSyncController,
  type FavoriteSyncSnapshot,
  type FavoriteSyncStorage,
} from "./favoriteSync.types";

interface FavoriteRecord {
  readonly identity: FavoriteIdentity;
  items: readonly UserFavorite[];
  pending: readonly FavoriteChange[];
  generation: number;
  ready: Promise<void>;
  loaded: boolean;
  writes: Promise<void>;
  syncing: Promise<void> | null;
  storageFailed: boolean;
  readFailed: boolean;
  conflicts: number;
}

const EMPTY: FavoriteSyncSnapshot = {
  identity: null,
  items: [],
  pendingCount: 0,
  conflicts: 0,
  ready: true,
  storageFailed: false,
};

export function createFavoriteSyncController(deps: {
  readonly storage: FavoriteSyncStorage;
  readonly randomId: () => string;
}): FavoriteSyncController {
  const records = new Map<string, FavoriteRecord>();
  const clearing = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  let current: FavoriteRecord | null = null;
  let snapshot = EMPTY;
  let bindingEpoch = 0;

  function publish() {
    if (!current) snapshot = EMPTY;
    else {
      const items = new Map(current.items.map((item) => [favoriteItemKey(item), item]));
      for (const change of current.pending)
        items.set(favoriteItemKey(change), {
          marketType: change.marketType,
          marketKey: change.marketKey,
          selected: change.selected,
          version: items.get(favoriteItemKey(change))?.version ?? 0,
        });
      snapshot = {
        identity: current.identity,
        items: [...items.values()],
        pendingCount: current.pending.length,
        conflicts: current.conflicts,
        ready: current.loaded,
        storageFailed: current.storageFailed,
      };
    }
    for (const listener of listeners) listener();
  }

  function persist(record: FavoriteRecord): Promise<void> {
    const generation = record.generation;
    const cache: FavoriteCache = { items: [...record.items], pending: [...record.pending] };
    record.writes = record.writes
      .then(async () => {
        if (generation !== record.generation) return;
        await deps.storage.write(record.identity, cache);
        record.storageFailed = false;
      })
      .catch(() => {
        record.storageFailed = true;
      })
      .then(() => {
        if (current === record) publish();
      });
    return record.writes;
  }

  function mergeItems(record: FavoriteRecord, items: readonly UserFavorite[]) {
    const merged = new Map(record.items.map((item) => [favoriteItemKey(item), item]));
    for (const item of items) {
      if ((merged.get(favoriteItemKey(item))?.version ?? -1) <= item.version)
        merged.set(favoriteItemKey(item), item);
    }
    record.items = [...merged.values()];
  }

  async function clearIdentity(identity: FavoriteIdentity): Promise<void> {
    const key = favoriteIdentityKey(identity);
    const record = records.get(key);
    if (record) {
      await record.ready;
      record.generation += 1;
      await record.writes;
    }
    await deps.storage.remove(identity);
    if (current === record) {
      current = null;
      publish();
    }
    records.delete(key);
  }

  async function synchronize(record: FavoriteRecord, api: FavoriteSyncApi): Promise<void> {
    const epoch = bindingEpoch;
    const generation = record.generation;
    await record.ready;
    if (
      current !== record ||
      epoch !== bindingEpoch ||
      generation !== record.generation ||
      clearing.has(favoriteIdentityKey(record.identity))
    )
      return;
    if (record.readFailed) {
      const cache = await deps.storage.read(record.identity);
      if (epoch !== bindingEpoch || generation !== record.generation) return;
      record.items = cache?.items ?? [];
      record.pending = cache?.pending ?? [];
      record.readFailed = false;
      record.storageFailed = false;
      publish();
    }
    await persist(record);
    if (current !== record || epoch !== bindingEpoch || generation !== record.generation) return;
    if (record.storageFailed) throw new Error("Favorite storage unavailable");
    let cursor: string | null = null;
    const cursors = new Set<string>();
    do {
      const page = await api.read(cursor);
      if (record.generation !== generation || epoch !== bindingEpoch) return;
      mergeItems(record, page.items);
      cursor = page.nextCursor;
      if (cursor !== null && cursors.has(cursor)) throw new Error("Favorite cursor repeated");
      if (cursor !== null) cursors.add(cursor);
    } while (cursor !== null);
    await persist(record);
    while (
      record.pending.length > 0 &&
      record.generation === generation &&
      current === record &&
      epoch === bindingEpoch
    ) {
      await record.writes;
      if (record.storageFailed) throw new Error("Favorite storage unavailable");
      if (record.generation !== generation || epoch !== bindingEpoch) return;
      const change = record.pending[0];
      if (!change) break;
      const response = await api.apply([change]);
      if (record.generation !== generation || epoch !== bindingEpoch) return;
      const result = response.results.find((value) => value.id === change.id);
      if (!result) throw new Error("Favorite operation result missing");
      if (favoriteItemKey(result.item) !== favoriteItemKey(change))
        throw new Error("Favorite operation item mismatch");
      const previous = record.items.find(
        (item) => favoriteItemKey(item) === favoriteItemKey(change),
      );
      const conflict =
        result.status === "conflict" || (previous?.version ?? 0) > result.item.version;
      const converged = result.status === "converged";
      let discardedOpposite = false;
      mergeItems(record, [result.item]);
      record.pending = record.pending
        .filter((value) => value.id !== change.id)
        .flatMap((value) => {
          if (
            favoriteItemKey(value) !== favoriteItemKey(change) ||
            value.baseVersion > change.baseVersion
          )
            return [value];
          if (conflict || converged) {
            if (value.selected !== result.item.selected) discardedOpposite = true;
            return [];
          }
          return [{ ...value, baseVersion: result.item.version }];
        });
      if (conflict || discardedOpposite) record.conflicts += 1;
      await persist(record);
    }
    if (current === record) publish();
  }

  return {
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async bindIdentity(identity) {
      bindingEpoch += 1;
      const epoch = bindingEpoch;
      if (identity === null) {
        current = null;
        publish();
        return;
      }
      const key = favoriteIdentityKey(identity);
      const cleanup = clearing.get(key);
      if (cleanup) {
        current = null;
        publish();
        // 清理失败保留原记录，由显式退出反馈；新会话仍可恢复这份未删成功的缓存。
        await cleanup.catch(() => undefined);
        if (epoch !== bindingEpoch) return;
      }
      let record = records.get(key);
      if (!record) {
        record = {
          identity,
          items: [],
          pending: [],
          generation: 0,
          ready: Promise.resolve(),
          loaded: false,
          writes: Promise.resolve(),
          syncing: null,
          storageFailed: false,
          readFailed: false,
          conflicts: 0,
        };
        const loading = record;
        const generation = loading.generation;
        loading.ready = deps.storage
          .read(identity)
          .then((cache) => {
            if (generation !== loading.generation) return;
            if (cache) {
              loading.items = cache.items;
              loading.pending = cache.pending;
            }
            loading.loaded = true;
          })
          .catch(() => {
            loading.storageFailed = true;
            loading.readFailed = true;
            loading.loaded = true;
          });
        records.set(key, loading);
      }
      current = record;
      publish();
      await record.ready;
      if (current === record) publish();
    },
    async setSelected(marketType: FavoriteMarketType, marketKey: string, selected: boolean) {
      const record = current;
      if (!record) return;
      const generation = record.generation;
      const epoch = bindingEpoch;
      await record.ready;
      if (
        current !== record ||
        record.generation !== generation ||
        epoch !== bindingEpoch ||
        clearing.has(favoriteIdentityKey(record.identity))
      )
        return;
      if (record.readFailed) throw new Error("Favorite cache unreadable");
      const item = record.items.find(
        (value) => value.marketType === marketType && value.marketKey === marketKey,
      );
      record.pending = [
        ...record.pending,
        { id: deps.randomId(), marketType, marketKey, selected, baseVersion: item?.version ?? 0 },
      ];
      publish();
      await persist(record);
      if (record.storageFailed) throw new Error("Favorite storage unavailable");
    },
    async synchronize(api) {
      const record = current;
      if (!record) return;
      if (!record.syncing)
        record.syncing = synchronize(record, api).finally(() => {
          record.syncing = null;
        });
      await record.syncing;
    },
    async clear(identity) {
      const key = favoriteIdentityKey(identity);
      let cleanup = clearing.get(key);
      if (!cleanup) {
        cleanup = clearIdentity(identity).finally(() => clearing.delete(key));
        clearing.set(key, cleanup);
      }
      await cleanup;
    },
  };
}
