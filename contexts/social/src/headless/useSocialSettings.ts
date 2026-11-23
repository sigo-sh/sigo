// 社交设置（SIGLA-2136）：两壳共用的读 / 改入口。设置归 SOCIAL_DB，经私信客户端的 HTTP 端口读写；
// 改已读回执时服务端会把开关推给已有会话（对等 + 回溯生效）。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { SocialSettingsUpdate } from "../application/settings/socialSettings";
import type { SocialSettingsView } from "../domain/socialSettings";
import { useSocialRuntime } from "./socialRuntime";

export function socialSettingsKey(userId: string | null) {
  return ["social-settings", userId] as const;
}

export interface SocialSettingsState {
  /** null = 未登录 / 壳未接私信 / 还没读回来。 */
  readonly settings: SocialSettingsView | null;
  readonly saving: boolean;
  readonly update: (update: SocialSettingsUpdate) => Promise<void>;
}

export function useSocialSettings(
  session: { readonly userId: string } | null | undefined,
): SocialSettingsState {
  const { dm } = useSocialRuntime();
  const userId = session?.userId ?? null;
  const queryClient = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 私信客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const query = useQuery({
    queryKey: socialSettingsKey(userId),
    queryFn: () => {
      if (dm === null) throw new Error("dm client missing");
      return dm.http.settings();
    },
    enabled: dm !== null && userId !== null,
    staleTime: 60_000,
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: (update: SocialSettingsUpdate) => {
      if (dm === null) return Promise.reject(new Error("dm client missing"));
      return dm.http.updateSettings(update);
    },
    onSuccess: (next) => queryClient.setQueryData(socialSettingsKey(userId), next),
  });
  return {
    settings: query.data ?? null,
    saving: mutation.isPending,
    update: async (update) => {
      await mutation.mutateAsync(update);
    },
  };
}
