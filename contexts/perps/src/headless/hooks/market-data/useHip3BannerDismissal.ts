import { useQuery, useQueryClient } from "@tanstack/react-query";

import type { Hip3BannerPreferenceStorage } from "../../../application/market/Hip3BannerPreferenceStorage";

/** 关闭只是一项本机便利偏好；失败仍保留 QueryClient 生命周期内的会话记忆。 */
export function useHip3BannerDismissal(
  coin: string | undefined,
  viewer: string | undefined,
  storage: Hip3BannerPreferenceStorage,
): {
  readonly isDismissed: boolean;
  readonly isReady: boolean;
  readonly dismiss: () => void;
} {
  const viewerKey = viewer?.toLowerCase() ?? "guest";
  const storageKey = `sigla.perps.hip3-banner-dismissed.v1:${encodeURIComponent(viewerKey)}:${encodeURIComponent(coin ?? "")}`;
  const queryKey = ["perps", "hip3-banner-dismissed", storageKey] as const;
  const queryClient = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- storage 是壳注入且与 App 同寿的适配器，不是偏好身份；coin/viewer/version 已由 storageKey 标识
  const query = useQuery({
    queryKey,
    enabled: coin !== undefined,
    queryFn: async () => {
      try {
        return (await storage.getItem(storageKey)) === "true";
      } catch {
        return false;
      }
    },
    staleTime: Infinity,
    gcTime: Infinity,
  });

  function dismiss(): void {
    if (coin === undefined) return;
    // 先取消在途读：冷启动慢读不能把用户刚关闭的提示条重新打开。
    void queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData(queryKey, true);
    void persist();
  }

  async function persist(): Promise<void> {
    try {
      await storage.setItem(storageKey, "true");
    } catch {
      // 写库失败只丢跨启动记忆，本会话的关闭态仍在。
    }
  }

  // 持久偏好未读完时先不显示提示，避免刷新时把已关闭的 banner 闪回。
  return {
    isDismissed: query.data ?? false,
    isReady: coin === undefined || !query.isPending,
    dismiss,
  };
}
