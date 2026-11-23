import { useEffect } from "react";
import { useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";

import { toast } from "@sigla/uikit/ui/sonner";
import { useUserSession } from "@sigla/users";
import { favoriteIdentityKey } from "@sigla/users/shell";

import { useWebFavorites } from "./useWebFavorites";
import { subscribeFavoriteWriteFailures, webFavorites } from "./webUserFavorites";

const SYNC_INTERVAL_MS = 30_000;

/** 有效会话下补同步收藏：进入 / 待同步修改变化 / 回到前台 / 重新联网时各一次，前台期间每 30 秒一次。不申请签名。 */
export function WebFavoritesRuntime() {
  const { t } = useLingui();
  const session = useUserSession();
  const state = useWebFavorites();
  const key = state.identity === null ? null : favoriteIdentityKey(state.identity);
  const { mutate: synchronize } = useMutation({
    mutationKey: ["user-favorites-sync"],
    // 同一时刻只跑一轮：排队的下一轮在上一轮结束后才取「之前」快照，冲突提示不会重复。
    scope: { id: "user-favorites-sync" },
    mutationFn: async () => {
      const before = webFavorites.controller.snapshot();
      await webFavorites.synchronize();
      const after = webFavorites.controller.snapshot();
      // 同一用户这一轮有修改按其他设备的更新裁决了：轻提示，用户可在新状态上再操作（ADR-0205）。
      if (after.identity === before.identity && after.conflicts > before.conflicts)
        toast.info(t`Favorites updated to match a newer change from another device.`);
    },
    retry: 1,
    gcTime: 0,
  });

  // 外部系统同步：云端收藏随本机修改与前台 / 联网补齐；失败保留待同步修改，下一次触发再试（重试幂等）。
  useEffect(() => {
    if (!state.ready || key === null || session.status !== "ready") return;
    const visible = () => document.visibilityState === "visible";
    const nudge = () => {
      if (visible() && navigator.onLine) synchronize();
    };
    nudge();
    document.addEventListener("visibilitychange", nudge);
    window.addEventListener("online", nudge);
    const interval = setInterval(nudge, SYNC_INTERVAL_MS);
    return () => {
      document.removeEventListener("visibilitychange", nudge);
      window.removeEventListener("online", nudge);
      clearInterval(interval);
    };
  }, [
    state.ready,
    key,
    session.status,
    session.revision,
    session.walletEpoch,
    state.pendingCount,
    synchronize,
  ]);

  // 外部事件订阅：用户的一次增删没能存进浏览器，在操作处如实提示（ADR-0205：本机存储失败不当作已保存）。
  useEffect(
    () =>
      subscribeFavoriteWriteFailures(() => {
        toast.error(
          t`Could not save favorites in this browser. Keep this page open and try again.`,
        );
      }),
    [t],
  );

  return null;
}
