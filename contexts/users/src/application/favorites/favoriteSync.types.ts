import type {
  FavoriteChange,
  FavoriteMarketType,
  FavoriteNetwork,
  FavoritePage,
  FavoriteResult,
  UserFavorite,
} from "../../domain/favorites/favorites.types";

export interface FavoriteIdentity {
  readonly apiOrigin: string;
  readonly userId: string;
  readonly walletAddress: string;
  readonly network: FavoriteNetwork;
}

export interface FavoriteCache {
  readonly items: readonly UserFavorite[];
  readonly pending: readonly FavoriteChange[];
}

export interface FavoriteSyncStorage {
  read(identity: FavoriteIdentity): Promise<FavoriteCache | null>;
  write(identity: FavoriteIdentity, cache: FavoriteCache): Promise<void>;
  remove(identity: FavoriteIdentity): Promise<void>;
}

export interface FavoriteSyncApi {
  read(cursor: string | null): Promise<FavoritePage>;
  apply(
    changes: readonly FavoriteChange[],
  ): Promise<{ readonly results: readonly FavoriteResult[] }>;
}

export interface FavoriteSyncSnapshot {
  readonly identity: FavoriteIdentity | null;
  readonly items: readonly UserFavorite[];
  readonly pendingCount: number;
  readonly conflicts: number;
  readonly ready: boolean;
  readonly storageFailed: boolean;
}

export interface FavoriteSyncController {
  snapshot(): FavoriteSyncSnapshot;
  subscribe(listener: () => void): () => void;
  bindIdentity(identity: FavoriteIdentity | null): Promise<void>;
  setSelected(marketType: FavoriteMarketType, marketKey: string, selected: boolean): Promise<void>;
  synchronize(api: FavoriteSyncApi): Promise<void>;
  clear(identity: FavoriteIdentity): Promise<void>;
}

export function favoriteIdentityKey(identity: FavoriteIdentity): string {
  return JSON.stringify([
    identity.apiOrigin,
    identity.userId,
    identity.walletAddress.toLowerCase(),
    identity.network,
  ]);
}

/** 一个用户身份在本机的收藏缓存 key（两壳同一份；身份任一维度不同即不同记录）。 */
export function favoriteCacheKey(identity: FavoriteIdentity): string {
  return `sigla:user-favorites:v1:${favoriteIdentityKey(identity)}`;
}

export function favoriteItemKey(item: {
  readonly marketType: FavoriteMarketType;
  readonly marketKey: string;
}): string {
  return `${item.marketType}:${item.marketKey}`;
}
