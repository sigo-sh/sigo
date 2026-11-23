// 群页频道栏的展示派生（SIGLA-2330，ADR-0278 §6，照 `web-group` / `mobile-group` / `*-group-announcements` 稿）：
// 图标由受众 × 发言权决定；未读点只标「有新内容」，不计数，当前频道不标；只有一个频道、被封禁、拿不到频道表时整条不显示。
// 两壳只负责把这里的结果画出来（图标 / 文案 / 读屏名）。

import { groupPostDenialOf } from "../group/groupChannels";
import type { ChannelAudience, ChannelPostPolicy, GroupRole } from "../social.types";

/** `hash` = 全体成员可读可发；`lock` = 只有 staff 可见；`megaphone` = 公告频道（全体可读、只有 staff 能发）。 */
export type GroupChannelGlyph = "hash" | "lock" | "megaphone";

interface ChannelRules {
  readonly audience: ChannelAudience;
  readonly postPolicy: ChannelPostPolicy;
}

export function groupChannelGlyph(channel: ChannelRules): GroupChannelGlyph {
  if (channel.audience === "staff") return "lock";
  if (channel.postPolicy === "staff") return "megaphone";
  return "hash";
}

export interface GroupChannelTab {
  readonly channelId: string;
  readonly name: string;
  readonly glyph: GroupChannelGlyph;
  readonly active: boolean;
  /** 有新内容（不计数）；当前频道恒 false。 */
  readonly hasUnread: boolean;
}

export interface GroupChannelBarInput {
  /** 我能看到的频道（群视图已按 position 排好、按受众滤好），带逐频道未读。 */
  readonly channels: readonly (ChannelRules & {
    readonly channelId: string;
    readonly name: string;
    readonly unreadCount: number;
  })[];
  readonly activeChannelId: string | null;
  readonly banned: boolean;
}

/** null = 不渲染频道栏。 */
export function groupChannelBar(input: GroupChannelBarInput): readonly GroupChannelTab[] | null {
  if (input.banned || input.channels.length <= 1) return null;
  return input.channels.map((channel) => {
    const active = channel.channelId === input.activeChannelId;
    return {
      channelId: channel.channelId,
      name: channel.name,
      glyph: groupChannelGlyph(channel),
      active,
      hasUnread: !active && channel.unreadCount > 0,
    };
  });
}

/**
 * 当前频道对我只读（成员但不是 staff，频道只许 staff 发）：输入区换成说明。
 * 访客（role = null）不在此列，走加入条；归档 / 禁言等别的门由各自分支处理。
 */
export function groupChannelReadOnly(
  role: GroupRole | null,
  channel: ChannelRules | undefined,
): boolean {
  if (role === null || channel === undefined) return false;
  return (
    groupPostDenialOf({
      role,
      audience: channel.audience,
      postPolicy: channel.postPolicy,
      archived: false,
    }) === "CHANNEL_READ_ONLY"
  );
}
