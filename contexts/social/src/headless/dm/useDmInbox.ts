// 私信收件箱（ADR-0252 §14 / §16）：前台常开收件箱 WS，交出可见的会话行（已有人发言、未隐藏）。会话列表与角标订阅它。
import { useEffect, useSyncExternalStore } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  inboxFoldersOf,
  INITIAL_INBOX_STATE,
  visibleInboxEntries,
} from "../../application/inbox/inboxState";
import type { DmMuteDuration, InboxEntryView } from "../../domain/value-objects/dmProtocol";
import type {
  GroupInboxEntryView,
  GroupMuteDuration,
  GroupNotifyLevel,
} from "../../domain/value-objects/groupInboxProtocol";
import { useSocialRuntime } from "../socialRuntime";

export interface DmInbox {
  /** 已登录且壳接了私信。 */
  readonly available: boolean;
  readonly entries: readonly InboxEntryView[];
  /** 已加入的群（ADR-0281 §1：一个群一个条目；未读 / 排序键要与群头合成，见 useSocialConversationSummaries）。 */
  readonly groups: readonly GroupInboxEntryView[];
  /** 按分区拆开：primary 进主列表；requests = 待接受的消息请求（不计角标）；spam = 可能是垃圾的请求。 */
  readonly primary: readonly InboxEntryView[];
  readonly requests: readonly InboxEntryView[];
  readonly spam: readonly InboxEntryView[];
  /** 收到过同步帧（之前不能判「列表为空」）。 */
  readonly synced: boolean;
  readonly connected: boolean;
  /** 置顶 / 取消置顶；已满 5 个时抛 `InboxRpcFailure("PIN_LIMIT")`。 */
  readonly pin: (conversationId: string, pinned: boolean) => Promise<void>;
  /** 静音（1h / 8h / forever）/ 取消静音（null）。 */
  readonly mute: (conversationId: string, duration: DmMuteDuration | null) => Promise<void>;
  /** 清空记录：只隐藏本人的历史，新消息到达时重新出现。 */
  readonly clearHistory: (conversationId: string) => Promise<void>;
  /** 群也能置顶（与私信共用 5 个上限）。 */
  readonly pinGroup: (groupId: string, pinned: boolean) => Promise<void>;
  /** 群通知级别（公开群 mentions / none，私密群多一档 all）。 */
  readonly setGroupNotify: (groupId: string, notify: GroupNotifyLevel) => Promise<void>;
  /** 群限时静音 1h / 8h；null = 取消静音。 */
  readonly muteGroup: (groupId: string, duration: GroupMuteDuration | null) => Promise<void>;
  /** 标群已读（按（群, 频道）约 1 秒合并，游标只前进）。 */
  readonly markGroupRead: (groupId: string, channelId: string, seq: number) => void;
}

const NOOP_SUBSCRIBE = () => () => undefined;
const INITIAL = () => INITIAL_INBOX_STATE;

/** 未登录 / 壳未接私信 → 空列表。屏失焦 / 进后台关流（ADR-0130），回前台按 rev 续传。 */
export function useDmInbox(
  session: { readonly userId: string } | null | undefined,
  demand: MarketDataDemand,
): DmInbox {
  const runtime = useSocialRuntime();
  const connector = session ? runtime.inboxFor(session.userId) : null;
  const state = useSyncExternalStore(
    connector?.subscribe ?? NOOP_SUBSCRIBE,
    connector?.getSnapshot ?? INITIAL,
  );
  // 订阅外部系统（收件箱 WS）：随连接器与前台态开关。
  useEffect(() => {
    if (connector === null || !demand.data) return;
    return connector.retain();
  }, [connector, demand.data]);
  const entries = visibleInboxEntries(state);
  const folders = inboxFoldersOf(entries);
  return {
    available: connector !== null,
    entries,
    groups: [...state.groups.values()],
    primary: folders.primary,
    requests: folders.requests,
    spam: folders.spam,
    synced: state.synced,
    connected: state.connected,
    pin: (conversationId, pinned) =>
      connector === null
        ? Promise.reject(new Error("DM_OFFLINE"))
        : connector.pin(conversationId, pinned),
    mute: (conversationId, duration) =>
      connector === null
        ? Promise.reject(new Error("DM_OFFLINE"))
        : connector.mute(conversationId, duration),
    clearHistory: (conversationId) =>
      connector === null
        ? Promise.reject(new Error("DM_OFFLINE"))
        : connector.clearHistory(conversationId),
    pinGroup: (groupId, pinned) =>
      connector === null
        ? Promise.reject(new Error("DM_OFFLINE"))
        : connector.pinGroup(groupId, pinned),
    setGroupNotify: (groupId, notify) =>
      connector === null
        ? Promise.reject(new Error("DM_OFFLINE"))
        : connector.setGroupNotify(groupId, notify),
    muteGroup: (groupId, duration) =>
      connector === null
        ? Promise.reject(new Error("DM_OFFLINE"))
        : connector.muteGroup(groupId, duration),
    markGroupRead: (groupId, channelId, seq) => connector?.markGroupRead(groupId, channelId, seq),
  };
}
