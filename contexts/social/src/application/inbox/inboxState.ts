// 客户端收件箱的状态机（ADR-0252 §14 / §17）：收件箱 WS 的帧落成按会话一行的表 + 已同步到的 rev。纯 reducer，
// 连接器只负责把帧喂进来。reset 整表替换；delta 按会话合并，只收 rev 更大的行（重连回放与实时帧交叠时去重）。
import {
  INBOX_SYNC_FRAME,
  type InboxEntryView,
  type InboxWireFrame,
} from "../../domain/value-objects/dmProtocol";
import type { GroupInboxEntryView } from "../../domain/value-objects/groupInboxProtocol";

export interface InboxState {
  /** 已收到过同步帧（之前不能判「列表为空」）。 */
  readonly synced: boolean;
  readonly connected: boolean;
  /** 已应用到的日志 rev；null = 还没同步过（重连拿全量）。 */
  readonly rev: number | null;
  readonly entries: ReadonlyMap<string, InboxEntryView>;
  /** 已加入的群（ADR-0281 §1：一个群一个条目）。已退出 / 被移出的从表里删掉。 */
  readonly groups: ReadonlyMap<string, GroupInboxEntryView>;
}

export const INITIAL_INBOX_STATE: InboxState = {
  synced: false,
  connected: false,
  rev: null,
  entries: new Map(),
  groups: new Map(),
};

export function reduceInboxFrame(state: InboxState, frame: InboxWireFrame): InboxState {
  if (frame.type === INBOX_SYNC_FRAME && frame.mode === "reset") {
    const groups = new Map<string, GroupInboxEntryView>();
    for (const group of frame.groups ?? [])
      if (group.entry !== null) groups.set(group.groupId, group.entry);
    return {
      ...state,
      synced: true,
      rev: frame.rev,
      entries: new Map(frame.entries.map((entry) => [entry.conversationId, entry])),
      groups,
    };
  }
  const entries = new Map(state.entries);
  for (const entry of frame.entries) {
    const existing = entries.get(entry.conversationId);
    if (existing === undefined || entry.rev > existing.rev)
      entries.set(entry.conversationId, entry);
  }
  const groups = new Map(state.groups);
  for (const group of frame.groups ?? []) {
    if (group.entry === null) {
      groups.delete(group.groupId);
      continue;
    }
    const existing = groups.get(group.groupId);
    if (existing === undefined || group.entry.rev > existing.rev)
      groups.set(group.groupId, group.entry);
  }
  return {
    ...state,
    synced: state.synced || frame.type === INBOX_SYNC_FRAME,
    rev: Math.max(state.rev ?? 0, frame.rev),
    entries,
    groups,
  };
}

/** 列表顺序：置顶在前，再按最后一条消息时刻倒序；没发言的会话（无消息）不进列表。 */
export function visibleInboxEntries(state: InboxState): InboxEntryView[] {
  return (
    [...state.entries.values()]
      // 没人发言的、隐藏的、私信缺对方的行不进列表
      .filter(
        (entry) =>
          entry.lastMessageId !== null &&
          entry.hiddenAt === null &&
          (entry.kind !== "dm" || entry.peerId !== null),
      )
      .sort(
        (a, b) =>
          (b.pinnedAt ?? "").localeCompare(a.pinnedAt ?? "") ||
          (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "") ||
          a.conversationId.localeCompare(b.conversationId),
      )
  );
}

/** 一行该显示 / 计入角标的未读数：消息请求（及垃圾格）恒 0——请求不推送、不计角标（ADR-0252 §3）。 */
export function inboxEntryUnreadCount(entry: InboxEntryView): number {
  return entry.folder === "primary" ? entry.unreadCount : 0;
}

/**
 * 收件箱按分区拆开（ADR-0252 §10 / §17，SIGLA-2137 / 2138）：primary 进主列表；requests 是没被接受的消息请求，
 * 单独一个筛选、不推送、不计角标；spam 是「可能是垃圾」的请求（新账户 / 带链接 / 被多人举报）与超出待处理上限
 * 折叠进来的旧请求——同样不推送、不计角标，单独一格（`requestSignal` 说明被折的原因）。
 */
export function inboxFoldersOf(entries: readonly InboxEntryView[]): {
  readonly primary: readonly InboxEntryView[];
  readonly requests: readonly InboxEntryView[];
  readonly spam: readonly InboxEntryView[];
} {
  return {
    primary: entries.filter((entry) => entry.folder === "primary"),
    requests: entries.filter((entry) => entry.folder === "requests"),
    spam: entries.filter((entry) => entry.folder === "spam"),
  };
}
