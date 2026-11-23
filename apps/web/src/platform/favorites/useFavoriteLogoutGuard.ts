import { useLingui } from "@lingui/react/macro";

import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { toast } from "@sigla/uikit/ui/sonner";

import { webFavorites } from "./webUserFavorites";

/**
 * 主动退出前的收藏收口（SIGLA-1709，ADR-0205）：有待同步修改（或本机存储已失败）先确认，取消就不退；之后清掉该用户在
 * 本浏览器的收藏缓存与待同步修改再退出，清不掉就不退。云端收藏不动，已提交的服务端操作不回滚。
 * 切钱包、断网、会话自然过期不经过这里：那些情况按用户保留待同步修改。
 */
export function useFavoriteLogoutGuard(logout: () => Promise<void>): () => Promise<void> {
  const { t } = useLingui();
  return async () => {
    const snapshot = webFavorites.controller.snapshot();
    if (!snapshot.ready) {
      toast.info(t`Favorites are still loading. Try logging out again once loading finishes.`);
      return;
    }
    const identity = snapshot.identity;
    if (identity !== null && (snapshot.pendingCount > 0 || snapshot.storageFailed)) {
      const discard = await confirm({
        title: t`Discard unsynced favorites?`,
        description: t`Logging out removes this user’s favorites and pending changes from this browser. Cloud favorites stay saved. Changes already submitted may still complete.`,
        cancelText: t`Cancel`,
        confirmText: t`Discard and log out`,
        confirmProps: { variant: "destructive" },
      });
      // 确认期间换了身份（会话过期 / 切钱包）：这次退出意图作废，不清别人的缓存。
      if (!discard || webFavorites.controller.snapshot().identity !== identity) return;
    }
    if (identity !== null) {
      try {
        await webFavorites.controller.clear(identity);
      } catch {
        toast.error(
          t`Could not clear this browser’s favorites. You are still logged in. Try again.`,
        );
        return;
      }
    }
    await logout();
  };
}
