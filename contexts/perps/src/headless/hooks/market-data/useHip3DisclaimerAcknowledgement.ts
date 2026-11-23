import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  HIP3_DISCLAIMER_STORAGE_KEY,
  type Hip3BannerPreferenceStorage,
} from "../../../application/market/Hip3BannerPreferenceStorage";

export { HIP3_DISCLAIMER_STORAGE_KEY };

const QUERY_KEY = ["perps", "hip3-disclaimer-acknowledged"] as const;

/** 确认只是一项本机便利偏好；读失败按「未确认」，写失败仍保留 QueryClient 生命周期内的会话记忆。 */
export function useHip3DisclaimerAcknowledgement(
  enabled: boolean,
  storage: Hip3BannerPreferenceStorage,
): {
  readonly acknowledged: boolean;
  readonly isReady: boolean;
  readonly acknowledge: () => void;
} {
  const queryClient = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- storage 是壳注入且与 App 同寿的适配器，不是偏好身份；key 恒定
  const query = useQuery({
    queryKey: QUERY_KEY,
    enabled,
    queryFn: async () => {
      try {
        return (await storage.getItem(HIP3_DISCLAIMER_STORAGE_KEY)) === "true";
      } catch {
        return false;
      }
    },
    staleTime: Infinity,
    gcTime: Infinity,
  });

  function acknowledge(): void {
    // 先取消在途读：冷启动慢读不能把用户刚确认的弹窗重新打开。
    void queryClient.cancelQueries({ queryKey: QUERY_KEY, exact: true });
    queryClient.setQueryData(QUERY_KEY, true);
    void persist();
  }

  async function persist(): Promise<void> {
    try {
      await storage.setItem(HIP3_DISCLAIMER_STORAGE_KEY, "true");
    } catch {
      // 写库失败只丢跨启动记忆，本会话的确认态仍在。
    }
  }

  // 持久偏好未读完时先不弹，避免已确认用户刷新时闪一下弹窗。
  return {
    acknowledged: query.data ?? false,
    isReady: !enabled || !query.isPending,
    acknowledge,
  };
}
