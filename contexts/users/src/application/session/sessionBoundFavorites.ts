import type { FavoriteNetwork } from "../../domain/favorites/favorites.types";
import { isUnauthorizedUserApiError } from "../../domain/userApiError";
import { UserSessionOperationError } from "../../domain/userSessionError";
import type { FavoriteSyncApi } from "../favorites/favoriteSync.types";
import type { UserApi } from "../ports";
import type { LiveUserSession } from "./liveUserSession";

interface SessionVersion {
  readonly session: LiveUserSession | null;
  readonly revision: number;
}

/**
 * 绑在**此刻这条会话**上的收藏读写（SIGLA-1709，ADR-0205「不借其他用户凭据同步」），没有会话给 `null`。
 * 发请求前后都核对仍是绑定时那条会话（同一条记录、同一会话版本）——换了就不发、不交结果（`superseded`），
 * 不拿新会话的凭据执行旧意图；401 只在这条会话仍是当前会话时结束它，旧会话的 401 晚到不动新会话。
 */
export function sessionBoundFavoriteSyncApi(
  network: FavoriteNetwork,
  deps: {
    readonly current: () => SessionVersion;
    readonly apiForOrigin: (apiOrigin: string) => UserApi;
    /** 带这条会话的 access token 调一次（过期先刷新、401 刷新后重试一次）。 */
    readonly withAccess: <T>(
      session: LiveUserSession,
      run: (accessToken: string) => Promise<T>,
    ) => Promise<T>;
    /** 结束一条会话（控制器自己再核对它仍是当前会话）。 */
    readonly invalidate: (revision: number, session: LiveUserSession, error: unknown) => void;
  },
): FavoriteSyncApi | null {
  const { session: bound, revision } = deps.current();
  if (bound === null) return null;
  const api = deps.apiForOrigin(bound.record.apiOrigin);
  const isCurrent = () => {
    const now = deps.current();
    return now.session === bound && now.revision === revision;
  };
  const run = async <T>(request: (accessToken: string) => Promise<T>): Promise<T> => {
    if (!isCurrent()) throw new UserSessionOperationError("superseded");
    try {
      const result = await deps.withAccess(bound, request);
      if (!isCurrent()) throw new UserSessionOperationError("superseded");
      return result;
    } catch (error) {
      if (isUnauthorizedUserApiError(error) && isCurrent()) deps.invalidate(revision, bound, error);
      throw error;
    }
  };
  return {
    read: (cursor) => run((token) => api.readFavorites(token, network, cursor)),
    apply: (changes) => run((token) => api.syncFavorites(token, network, changes)),
  };
}
