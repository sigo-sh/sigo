export type FavoriteNetwork = "mainnet" | "testnet";
/** 逐项收藏的种类：市场三类 + 收藏交易员（ADR-0251）。 */
export type FavoriteMarketType = "perps" | "spot" | "outcome" | "trader";

/** 收藏交易员的 `marketKey` = 小写完整 0x 地址；地址与 Sigla 身份无关（是否显示成公开用户由交易员页反查决定）。 */
export function isTraderFavoriteKey(marketKey: string): boolean {
  return /^0x[0-9a-f]{40}$/.test(marketKey);
}

/**
 * 一种收藏的 `marketKey` 是否合法：通用字符集 + 各类型的稳定键形状。
 * 解码（`userDataWire`）与服务端写入口共用，新增类型时只改这一处。
 */
export function isValidFavoriteKey(marketType: FavoriteMarketType, marketKey: string): boolean {
  if (!/^[A-Za-z0-9_:.@/-]{1,128}$/.test(marketKey)) return false;
  if (marketType === "outcome") return /^(question|standalone):\d+$/.test(marketKey);
  if (marketType === "trader") return isTraderFavoriteKey(marketKey);
  return true;
}

export interface UserFavorite {
  readonly marketType: FavoriteMarketType;
  readonly marketKey: string;
  readonly selected: boolean;
  readonly version: number;
}

export interface FavoriteChange extends Omit<UserFavorite, "version"> {
  readonly id: string;
  readonly baseVersion: number;
}

export interface FavoriteResult {
  readonly id: string;
  readonly status: "applied" | "converged" | "conflict";
  readonly item: UserFavorite;
}

export interface FavoritePage {
  readonly items: readonly UserFavorite[];
  readonly nextCursor: string | null;
}

export interface FavoritesRepository {
  list(userId: string, network: FavoriteNetwork, cursor: string): Promise<FavoritePage>;
  apply(
    userId: string,
    network: FavoriteNetwork,
    change: FavoriteChange,
    now: string,
  ): Promise<FavoriteResult>;
}
