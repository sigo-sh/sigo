// 群里的持仓徽章（ADR-0278 §12，SIGLA-2295）：**只为屏上可见的发言者**取数——先按 userId 读服务端发言者视图拿地址
// （未开启「公开交易表现」的人没有地址），再按地址直连 HL 读持仓（60 秒缓存 / 并发上限在 reader 里），最后交给
// domain 的 `groupPositionBadgeOf` 判「显示哪条」；壳只格式化。
// 取数按发言者拆成独立 query：滚动时只新增可见的人，不因集合变化把已经拿到的地址 / 持仓全部重取。
/* eslint-disable @tanstack/query/exhaustive-deps -- 群聊客户端 / HL 读器都是装配根注入的 runtime 常量，不是数据维度，不进 queryKey */
import { useQueries } from "@tanstack/react-query";

import {
  groupPositionBadgeOf,
  type GroupPositionBadge,
} from "../../domain/calculators/groupPositionBadge";
import { groupBoundPerpCoinsOf } from "../../domain/group/groupMarketBinding";
import type { GroupOrigin } from "../../domain/social.types";
import { useSocialRuntime } from "../socialRuntime";

export function groupSpeakerKey(groupId: string, userId: string) {
  return ["group-speaker", groupId, userId] as const;
}

export function groupSpeakerPositionsKey(address: string) {
  return ["group-speaker-positions", address] as const;
}

/** 一次最多为多少屏上发言者取数（服务端请求形状闸 `GROUP_SPEAKER_LOOKUP_LIMIT` 同量级）。 */
export const GROUP_VISIBLE_SPEAKERS_LIMIT = 50;

export interface GroupSpeakerBadges {
  /** 某个发言者的徽章；不该显示（未公开、运营号、自动群无绑定、无持仓）→ null。 */
  readonly badgeFor: (senderId: string) => GroupPositionBadge | null;
}

export function useGroupSpeakerBadges(input: {
  readonly groupId: string;
  readonly origin: GroupOrigin;
  /** 自动群绑定的市场（群视图 `boundMarkets`，SIGLA-2328）；缺省 / 空 → 自动群不显示徽章。 */
  readonly boundMarkets?: readonly string[];
  /** 屏上可见消息的发言者；只对这些 userId 取数。 */
  readonly senderIds: readonly string[];
  /** 运营账号（恒不显示；目录随运营台交付，这里先留口）。 */
  readonly operatorIds?: readonly string[];
}): GroupSpeakerBadges {
  const runtime = useSocialRuntime();
  const groups = runtime.groups;
  const reader = runtime.speakerPositions;
  const boundCoins = groupBoundPerpCoinsOf(input.boundMarkets ?? []);
  const operatorIds = input.operatorIds ?? [];
  // 去重并截断（同一发言人发多条只查一次；稳定顺序让 query 身份可缓存）。
  const senderIds = [...new Set(input.senderIds)].slice(0, GROUP_VISIBLE_SPEAKERS_LIMIT);

  const speakers = useQueries({
    queries: senderIds.map((userId) => ({
      queryKey: groupSpeakerKey(input.groupId, userId),
      queryFn: async () => {
        if (groups === null) throw new Error("group client missing");
        const { speakers: rows } = await groups.http.speakers(input.groupId, [userId]);
        return rows.find((row) => row.userId === userId) ?? { userId };
      },
      enabled: groups !== null,
      retry: false,
      staleTime: 60_000,
    })),
  });
  const addresses = speakers.map((query) => query.data?.address);

  const positions = useQueries({
    queries: addresses.map((address) => ({
      queryKey: groupSpeakerPositionsKey(address ?? ""),
      queryFn: () => (reader === null ? Promise.resolve([]) : reader.read(address ?? "")),
      enabled: reader !== null && address !== undefined,
      staleTime: 60_000,
      retry: false,
    })),
  });

  const badges = new Map<string, GroupPositionBadge>();
  senderIds.forEach((senderId, index) => {
    const address = addresses[index];
    if (address === undefined) return;
    const rows = positions[index]?.data;
    if (rows === undefined) return;
    const badge = groupPositionBadgeOf({
      origin: input.origin,
      boundCoins,
      isOperator: operatorIds.includes(senderId),
      positions: rows,
    });
    if (badge !== null) badges.set(senderId, badge);
  });
  return { badgeFor: (senderId) => badges.get(senderId) ?? null };
}

/* eslint-enable @tanstack/query/exhaustive-deps -- 恢复其它文件的规则 */
