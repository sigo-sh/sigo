// 群页频道栏（SIGLA-2329）：我能看到的频道 + 逐频道未读与 @ 数。频道表来自群视图（`useGroupConversation().channels`），
// 已读游标与提及来自本人收件箱条目，最新序号取「群视图 / 分片推来的值」与群头里较新的一个。算法在
// `groupChannelUnreads`（domain/calculators），这里只做数据拼装。
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { groupChannelBar, type GroupChannelTab } from "../../domain/calculators/groupChannelBar";
import {
  groupChannelUnreads,
  type GroupChannelUnread,
} from "../../domain/calculators/groupInboxView";
import type { GroupChannelView } from "../../domain/value-objects/groupProtocol";
import { useDmInbox } from "../dm/useDmInbox";
import { useGroupHeads } from "./useGroupHeads";

export interface GroupChannelListItem
  extends GroupChannelView, Omit<GroupChannelUnread, "channelId"> {}

/**
 * `channels` 原样排序（群视图已按 position 排好）；访客 / 未登录没有收件箱条目，未读全 0。
 * `visible` = 频道栏在屏上（不可见时停拉群头，ADR-0281 §5）。
 */
export function useGroupChannelList(
  session: { readonly userId: string } | null | undefined,
  demand: MarketDataDemand,
  groupId: string,
  channels: readonly GroupChannelView[],
  visible: boolean,
): readonly GroupChannelListItem[] {
  const inbox = useDmInbox(session, demand);
  const heads = useGroupHeads(session, demand, visible);
  const entry = inbox.groups.find((item) => item.groupId === groupId);
  const head = heads.heads.get(groupId);
  const headSeqs = new Map((head?.channels ?? []).map((item) => [item.channelId, item.lastSeq]));
  const latest = channels.map((channel) => ({
    channelId: channel.channelId,
    lastSeq: Math.max(channel.lastSeq, headSeqs.get(channel.channelId) ?? 0),
  }));
  const unreads = groupChannelUnreads(entry, latest);
  return channels.map((channel, index) => ({
    ...channel,
    lastSeq: latest[index]?.lastSeq ?? channel.lastSeq,
    unreadCount: unreads[index]?.unreadCount ?? 0,
    mentionCount: unreads[index]?.mentionCount ?? 0,
  }));
}

/**
 * 频道栏（SIGLA-2330）：`useGroupChannelList` + `groupChannelBar` 一步到位，两壳直接画。
 * null = 不渲染（只有一个频道 / 被封禁 / 拿不到频道表）；不渲染时也不拉群头。
 */
export function useGroupChannelBar(
  session: { readonly userId: string } | null | undefined,
  demand: MarketDataDemand,
  group: {
    readonly groupId: string;
    readonly banned: boolean;
    readonly channels: readonly GroupChannelView[];
    readonly activeChannelId: string | null;
  },
): readonly GroupChannelTab[] | null {
  const shown = !group.banned && group.channels.length > 1;
  const channels = useGroupChannelList(session, demand, group.groupId, group.channels, shown);
  return groupChannelBar({
    channels,
    activeChannelId: group.activeChannelId,
    banned: group.banned,
  });
}
