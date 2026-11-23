// 个人页 Message 按钮的显隐（ADR-0252 §10 / §19）：问 availability（无副作用）。denied 不说明原因——按钮直接不出现，
// 屏蔽与「对方不收私信」看起来一样。
import { useQuery } from "@tanstack/react-query";

import type { DmEntryMode } from "../../domain/dm/dmEligibility";
import { useSocialRuntime } from "../socialRuntime";

export function dmAvailabilityKey(userId: string | null, peerId: string) {
  return ["dm-availability", userId, peerId] as const;
}

export interface DmEntry {
  /** 结果未出 / 壳未接私信 / 未登录 → null。 */
  readonly mode: DmEntryMode | null;
  readonly canMessage: boolean;
}

export function useDmEntry(
  session: { readonly userId: string } | null | undefined,
  peerId: string,
): DmEntry {
  const { dm } = useSocialRuntime();
  const userId = session?.userId ?? null;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 私信客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const query = useQuery({
    queryKey: dmAvailabilityKey(userId, peerId),
    queryFn: () => {
      if (dm === null) throw new Error("dm client missing");
      return dm.http.availability(peerId);
    },
    enabled: dm !== null && userId !== null && userId !== peerId && peerId !== "",
    staleTime: 60_000,
  });
  const mode = query.data ?? null;
  // request（陌生人）也能发起：消息进对方请求箱，接受前只能发一条纯文本（SIGLA-2137）。
  return { mode, canMessage: mode === "direct" || mode === "request" };
}
