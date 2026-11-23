import type {
  FavoriteChange,
  FavoriteNetwork,
  FavoritesRepository,
} from "../../domain/favorites/favorites.types";

export async function syncUserFavorites(
  repository: FavoritesRepository,
  userId: string,
  network: FavoriteNetwork,
  operations: readonly FavoriteChange[],
  now: number,
) {
  // 同一批次按用户操作顺序处理，各项独立裁决，不因一项冲突丢掉其他市场的修改。
  const results = [];
  for (const operation of operations) {
    results.push(await repository.apply(userId, network, operation, new Date(now).toISOString()));
  }
  return { results };
}
