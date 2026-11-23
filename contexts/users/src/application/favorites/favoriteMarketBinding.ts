import type { FavoriteMarketType, FavoriteNetwork } from "../../domain/favorites/favorites.types";
import type { UserSessionSnapshot } from "../session/userSession.types";
import type { FavoriteIdentity, FavoriteSyncController } from "./favoriteSync.types";

/**
 * 收藏的两壳共用接线（ADR-0205，SIGLA-1709 从 Mobile 抽出）：市场组件继续消费各 context 自己的收藏 store，
 * 这里在两种来源之间切换投影——
 *
 * - 有用户身份：store 显示该用户的云端集合（含待同步修改），用户在 store 上的增删转成逐项修改交给同步控制器；
 * - 游客：store 显示本机游客集合，修改写回游客存储（沿用各 store 原有持久化形状）。用户投影从不写进游客集合。
 *
 * 壳负责两件事：启动时把各 store 恢复成游客集合、再把它们的持久化换成不落盘的内存存储；以及给出当前身份。
 */

/** 各市场收藏 store 的最小面（`createLocalKeySetStore` 的子集）。 */
export interface FavoriteKeySetStore {
  getState(): { readonly keys: readonly string[] };
  setState(state: { keys: string[] }): void;
  subscribe(
    listener: (
      next: { readonly keys: readonly string[] },
      previous: { readonly keys: readonly string[] },
    ) => void,
  ): () => void;
}

export interface FavoriteMarketStore {
  readonly marketType: FavoriteMarketType;
  /** 游客集合在本机存储里的 key（即该 store 原来的持久化 key）。 */
  readonly storageKey: string;
  readonly store: FavoriteKeySetStore;
}

export interface FavoriteIdentitySource {
  /**
   * 此刻应绑定的收藏身份；`null` = 游客（未登录 / 观察账户 / 会话不可用）。`scope` 是这条会话的非 secret 作用域
   * （含会话版本与账户切换代际）：同一身份重新登录也算换了，进行中的导入随之作废。
   */
  current(): { readonly identity: FavoriteIdentity; readonly scope: string } | null;
  subscribe(listener: () => void): () => void;
}

/**
 * 用户会话 → 收藏身份：会话已建立才有身份，恢复中 / 未登录 / 出错一律 `null`（游客）。`scope` 带会话版本与账户切换代际。
 * 壳在此之上再叠自己的开放条件（如 Mobile 的能力开关、观察账户）。
 */
export function favoriteIdentityOfSession(
  snapshot: UserSessionSnapshot,
  network: FavoriteNetwork,
): ReturnType<FavoriteIdentitySource["current"]> {
  if (
    snapshot.status !== "ready" ||
    !snapshot.sessionPresent ||
    snapshot.apiOrigin === null ||
    snapshot.walletAddress === null ||
    snapshot.userId === null
  )
    return null;
  const identity = {
    apiOrigin: snapshot.apiOrigin,
    userId: snapshot.userId,
    walletAddress: snapshot.walletAddress,
    network,
  };
  return { identity, scope: JSON.stringify([identity, snapshot.revision, snapshot.walletEpoch]) };
}

export interface FavoriteMarketBinding {
  /**
   * 明确导入：只把游客集合里的已选项加进当前用户，既有云端集合与游客集合都保留。全部加完回 `true`；
   * 没有用户身份或途中换了会话即停、回 `false`（已加的项照常同步）。
   */
  importGuest(): Promise<boolean>;
  dispose(): void;
}

export function bindFavoriteMarkets(deps: {
  readonly controller: FavoriteSyncController;
  readonly markets: readonly FavoriteMarketStore[];
  /** 游客集合的本机存储（失败只吞掉：游客集合仍在内存里生效）。 */
  readonly guestStorage: { setItem(key: string, value: string): unknown };
  readonly identity: FavoriteIdentitySource;
  /** 用户在 store 上的一次增删没能存进本机（存储失败等）：让壳在操作处如实提示，不当作已保存。 */
  readonly onWriteFailed?: (error: unknown) => void;
}): FavoriteMarketBinding {
  const { controller, markets } = deps;
  const guest = new Map<FavoriteMarketType, readonly string[]>(
    markets.map((market) => [market.marketType, market.store.getState().keys]),
  );
  let projecting = false;
  let scope: string | null | undefined;

  const project = () => {
    const snapshot = controller.snapshot();
    projecting = true;
    try {
      for (const market of markets) {
        const keys =
          snapshot.identity === null
            ? [...(guest.get(market.marketType) ?? [])]
            : snapshot.items
                .filter((item) => item.marketType === market.marketType && item.selected)
                .map((item) => item.marketKey);
        const previous = market.store.getState().keys;
        if (keys.length !== previous.length || keys.some((key, index) => key !== previous[index]))
          market.store.setState({ keys });
      }
    } finally {
      projecting = false;
    }
  };

  const subscriptions = markets.map((market) =>
    market.store.subscribe((next, previous) => {
      if (projecting || next.keys === previous.keys) return;
      if (controller.snapshot().identity !== null) {
        for (const key of new Set([...previous.keys, ...next.keys])) {
          if (previous.keys.includes(key) !== next.keys.includes(key))
            void controller
              .setSelected(market.marketType, key, next.keys.includes(key))
              .catch((error: unknown) => {
                project();
                deps.onWriteFailed?.(error);
              });
        }
      } else {
        guest.set(market.marketType, next.keys);
        // 写失败（含 localStorage 配额的同步抛错）只吞掉：游客集合仍在内存里生效，与改造前一致。
        try {
          void Promise.resolve(
            deps.guestStorage.setItem(
              market.storageKey,
              JSON.stringify({ state: { keys: next.keys }, version: 0 }),
            ),
          ).catch(() => undefined);
        } catch {
          // 同上。
        }
      }
    }),
  );

  const bind = () => {
    const current = deps.identity.current();
    const key = current === null ? null : current.scope;
    if (key === scope) return;
    scope = key;
    void controller.bindIdentity(current === null ? null : current.identity);
  };

  subscriptions.push(controller.subscribe(project), deps.identity.subscribe(bind));
  bind();
  project();

  return {
    async importGuest() {
      const identity = controller.snapshot().identity;
      const startScope = deps.identity.current()?.scope ?? null;
      if (identity === null || startScope === null) return false;
      for (const [marketType, keys] of guest) {
        for (const key of keys) {
          if (
            controller.snapshot().identity !== identity ||
            deps.identity.current()?.scope !== startScope
          )
            return false;
          if (
            !controller
              .snapshot()
              .items.some(
                (item) => item.marketType === marketType && item.marketKey === key && item.selected,
              )
          )
            await controller.setSelected(marketType, key, true);
        }
      }
      return true;
    },
    dispose() {
      for (const unsubscribe of subscriptions) unsubscribe();
    },
  };
}
