import { useEffect } from "react";
import { useLingui } from "@lingui/react/macro";
import { onlineManager, useMutation } from "@tanstack/react-query";

import { useUserSession } from "@sigla/users";
import { favoriteIdentityKey } from "@sigla/users/shell";

import { notify } from "../feedback/feedback";
import { useIsAppActive } from "../navigation/appForeground";
import { ensureLoginDevice } from "../users/loginInstallation";
import { withUserData } from "../users/userDataAccess";
import { userSessionMetadataOf } from "../users/userSessionAccess";
import { mobileFavorites } from "./mobileFavorites";
import { useUserFavorites } from "./useUserFavorites";

/** 前台、有效会话下补同步；联网 / 回前台会由 React Query 重试，不申请签名。 */
export function UserFavoritesRuntime() {
  const { t } = useLingui();
  const session = useUserSession();
  const metadata = userSessionMetadataOf(session);
  const state = useUserFavorites();
  const active = useIsAppActive();
  const key = state.identity === null ? null : favoriteIdentityKey(state.identity);
  const { mutate: synchronize } = useMutation({
    mutationKey: ["user-favorites-sync"],
    mutationFn: async () => {
      const identity = state.identity;
      if (!metadata || !identity) return null;
      await ensureLoginDevice(metadata);
      await mobileFavorites.synchronize({
        read: (cursor) =>
          withUserData(metadata, (api, token) =>
            api.readFavorites(token, identity.network, cursor),
          ),
        apply: (changes) =>
          withUserData(metadata, (api, token) =>
            api.syncFavorites(token, identity.network, changes),
          ),
      });
      return null;
    },
    retry: 1,
    gcTime: 0,
  });
  useEffect(() => {
    if (!active || !state.ready || key === null || session.status !== "ready") return;
    synchronize();
    const unsubscribe = onlineManager.subscribe((online) => {
      if (online) synchronize();
    });
    const interval = setInterval(() => {
      if (onlineManager.isOnline()) synchronize();
    }, 30_000);
    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [
    active,
    state.ready,
    key,
    session.status,
    session.revision,
    session.walletEpoch,
    state.pendingCount,
    synchronize,
  ]);
  useEffect(() => {
    if (state.conflicts > 0)
      notify(t`Favorites updated to match a newer change from another device.`, "info");
  }, [key, state.conflicts, t]);
  return null;
}
