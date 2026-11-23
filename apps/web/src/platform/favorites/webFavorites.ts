import type { LocalKeySetStorage, Network } from "@sigla/shared-kernel";
import {
  bindFavoriteMarkets,
  type FavoriteIdentitySource,
  type FavoriteMarketBinding,
  type FavoriteMarketStore,
  type FavoriteSyncController,
  type FavoriteSyncStorage,
  type UserSessionController,
} from "@sigla/users";
import {
  createFavoriteSyncController,
  decodeFavoriteCache,
  encodeFavoriteCache,
  favoriteCacheKey,
  favoriteIdentityKey,
  favoriteIdentityOfSession,
} from "@sigla/users/shell";

/**
 * Web 的用户收藏（SIGLA-1709，ADR-0205）：扫码登录后与手机读写同一用户的云端收藏。合并规则、离线待同步、逐项裁决、
 * 游客 / 用户投影与显式导入都在 `@sigla/users`，与 Mobile 同一份；这里只接 Web 的三样东西——浏览器存储、扫码会话、
 * 补同步入口。
 */

export interface WebStringStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
}

type FavoriteSession = Pick<UserSessionController, "snapshot" | "subscribe" | "favoriteSyncApi">;

/**
 * 每个用户身份（API 环境 × 用户 × 钱包 × 市场网络）一条浏览器记录：切钱包、断网、会话自然过期都留着，
 * 只有主动退出时清。读写失败（存储被禁用 / 配额满）以拒绝返回，由控制器标成本机存储失败，不当作已保存。
 */
function createBrowserFavoriteCache(storage: WebStringStorage): FavoriteSyncStorage {
  // 包一层 then：同步抛错（存储被禁用 / 配额满）也变成拒绝。
  const attempt = <T>(operation: () => T): Promise<T> => Promise.resolve().then(operation);
  return {
    read: (identity) =>
      attempt(() => {
        const value = storage.getItem(favoriteCacheKey(identity));
        return value === null ? null : decodeFavoriteCache(JSON.parse(value));
      }),
    write: (identity, cache) =>
      attempt(() => storage.setItem(favoriteCacheKey(identity), encodeFavoriteCache(cache))),
    remove: (identity) => attempt(() => storage.removeItem(favoriteCacheKey(identity))),
  };
}

/** 当前扫码会话 → 收藏身份；会话未就绪（恢复中 / 已退出 / 已过期 / 验证失败）= 游客。 */
function createSessionIdentitySource(
  session: FavoriteSession,
  network: () => Network,
): FavoriteIdentitySource {
  return {
    current: () => favoriteIdentityOfSession(session.snapshot(), network()),
    subscribe: (listener) => session.subscribe(listener),
  };
}

export interface WebFavorites {
  readonly controller: FavoriteSyncController;
  /** 接上各市场收藏 store；`guestStorage` 是游客集合原来的持久化存储。 */
  bind(options: {
    readonly markets: readonly FavoriteMarketStore[];
    readonly guestStorage: Pick<LocalKeySetStorage, "setItem">;
    /** 用户的一次增删没能存进浏览器：在操作处如实提示。 */
    readonly onWriteFailed?: () => void;
  }): FavoriteMarketBinding;
  /** 用当前会话补同步；没有会话（或会话已不是收藏绑定的那位用户）就什么都不做。 */
  synchronize(): Promise<void>;
}

export function createWebFavorites(deps: {
  readonly storage: WebStringStorage;
  readonly session: FavoriteSession;
  readonly network: () => Network;
  readonly randomId: () => string;
}): WebFavorites {
  const controller = createFavoriteSyncController({
    storage: createBrowserFavoriteCache(deps.storage),
    randomId: deps.randomId,
  });
  const identity = createSessionIdentitySource(deps.session, deps.network);
  return {
    controller,
    bind: ({ markets, guestStorage, onWriteFailed }) =>
      bindFavoriteMarkets({
        controller,
        markets,
        guestStorage,
        identity,
        ...(onWriteFailed === undefined ? {} : { onWriteFailed }),
      }),
    async synchronize() {
      const bound = controller.snapshot().identity;
      const current = identity.current();
      if (
        bound === null ||
        current === null ||
        favoriteIdentityKey(bound) !== favoriteIdentityKey(current.identity)
      )
        return;
      // 读写绑在此刻这条会话上：途中换了身份，旧请求不发、结果不交（不借别的用户凭据上传）。
      const api = deps.session.favoriteSyncApi(bound.network);
      if (api !== null) await controller.synchronize(api);
    },
  };
}
