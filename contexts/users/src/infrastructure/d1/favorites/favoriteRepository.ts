import type {
  FavoriteChange,
  FavoriteMarketType,
  FavoriteNetwork,
  FavoriteResult,
  FavoritesRepository,
  UserFavorite,
} from "../../../domain/favorites/favorites.types";
import { UserError } from "../../../domain/userError";
import type { UserD1Session } from "../d1.types";

interface FavoriteRow {
  market_type: FavoriteMarketType;
  market_key: string;
  selected: number;
  version: number;
}

interface ReceiptRow extends FavoriteRow {
  cas_applied: number;
  network: FavoriteNetwork;
  base_version: number;
  requested_selected: number;
}

function favoriteOf(row: FavoriteRow): UserFavorite {
  return {
    marketType: row.market_type,
    marketKey: row.market_key,
    selected: row.selected === 1,
    version: row.version,
  };
}

export function createD1FavoritesRepository(db: UserD1Session): FavoritesRepository {
  return {
    async list(userId, network, cursor) {
      const rows = await db
        .prepare(
          `SELECT market_type,market_key,selected,version FROM user_favorites
        WHERE user_id=? AND network=? AND market_type||':'||market_key>?
        ORDER BY market_type,market_key LIMIT 201`,
        )
        .bind(userId, network, cursor)
        .all<FavoriteRow>();
      const page = rows.results.slice(0, 200);
      const last = page.at(-1);
      return {
        items: page.map(favoriteOf),
        nextCursor:
          rows.results.length > 200 && last ? `${last.market_type}:${last.market_key}` : null,
      };
    },
    apply: (userId, network, change, now) => applyFavorite(db, userId, network, change, now),
  };
}

async function applyFavorite(
  db: UserD1Session,
  userId: string,
  network: FavoriteNetwork,
  change: FavoriteChange,
  now: string,
): Promise<FavoriteResult> {
  const selected = change.selected ? 1 : 0;
  await db.batch([
    db
      .prepare(
        `INSERT INTO user_favorites(user_id,network,market_type,market_key,selected,version,last_operation_id)
      SELECT ?,?,?,?,?,1,? WHERE ?=0 AND NOT EXISTS(
        SELECT 1 FROM user_favorite_operations WHERE user_id=? AND operation_id=?)
      ON CONFLICT(user_id,network,market_type,market_key) DO NOTHING`,
      )
      .bind(
        userId,
        network,
        change.marketType,
        change.marketKey,
        selected,
        change.id,
        change.baseVersion,
        userId,
        change.id,
      ),
    db
      .prepare(
        `UPDATE user_favorites SET selected=?,version=version+1,last_operation_id=?
      WHERE user_id=? AND network=? AND market_type=? AND market_key=? AND version=?
        AND NOT EXISTS(SELECT 1 FROM user_favorite_operations WHERE user_id=? AND operation_id=?)`,
      )
      .bind(
        selected,
        change.id,
        userId,
        network,
        change.marketType,
        change.marketKey,
        change.baseVersion,
        userId,
        change.id,
      ),
    db
      .prepare(
        `INSERT INTO user_favorite_operations
      (user_id,operation_id,network,market_type,market_key,base_version,requested_selected,selected,version,cas_applied,created_at)
      SELECT ?,?,?,?,?,?,?,COALESCE(f.selected,0),COALESCE(f.version,0),COALESCE(f.last_operation_id=?,0),?
      FROM (SELECT 1) LEFT JOIN user_favorites f ON f.user_id=? AND f.network=? AND f.market_type=? AND f.market_key=?
      WHERE NOT EXISTS(SELECT 1 FROM user_favorite_operations WHERE user_id=? AND operation_id=?)`,
      )
      .bind(
        userId,
        change.id,
        network,
        change.marketType,
        change.marketKey,
        change.baseVersion,
        selected,
        change.id,
        now,
        userId,
        network,
        change.marketType,
        change.marketKey,
        userId,
        change.id,
      ),
  ]);
  const receipt = await db
    .prepare(
      `SELECT network,market_type,market_key,base_version,requested_selected,selected,version,cas_applied
    FROM user_favorite_operations WHERE user_id=? AND operation_id=?`,
    )
    .bind(userId, change.id)
    .first<ReceiptRow>();
  if (!receipt) throw new Error("Favorite operation receipt missing");
  if (
    receipt.network !== network ||
    receipt.market_type !== change.marketType ||
    receipt.market_key !== change.marketKey ||
    receipt.base_version !== change.baseVersion ||
    receipt.requested_selected !== selected
  )
    throw new UserError("VALIDATION_ERROR");
  return {
    id: change.id,
    status:
      receipt.cas_applied === 1
        ? "applied"
        : receipt.selected === selected
          ? "converged"
          : "conflict",
    item: favoriteOf(receipt),
  };
}
