// 收件箱连接器（ADR-0252 §14 / §16）：收件箱 WS 常开（前台），把帧落进 `InboxState`，供会话列表 / 角标订阅。
// React-free：hook 层用 `useSyncExternalStore` 订阅。重连时带上已同步到的 rev，服务端只回放差量（超保留则全量重建）。
import {
  dropRejectedOutgoing,
  findConversationStore,
  resyncConversation,
  type ConversationStore,
} from "@sigla/conversation-store";

import {
  INITIAL_INBOX_STATE,
  reduceInboxFrame,
  type InboxState,
} from "../../application/inbox/inboxState";
import {
  DmOfflineError,
  type InboxConnection,
  type InboxTransport,
} from "../../application/ports/dmTransport";
import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import type { DmMuteDuration } from "../../domain/value-objects/dmProtocol";
import type {
  GroupMuteDuration,
  GroupNotifyLevel,
} from "../../domain/value-objects/groupInboxProtocol";
import { channelConversationKey } from "../dm/DirectConversationConnector";

/** 已读上报的客户端节流窗口（ADR-0281 §3：约 1 秒）。 */
export const GROUP_READ_THROTTLE_MS = 1_000;

export interface SocialInboxConnector {
  readonly getSnapshot: () => InboxState;
  readonly subscribe: (listener: () => void) => () => void;
  /** 建流（引用计数：多处订阅只开一条，最后一处释放才关）。 */
  readonly retain: () => () => void;
  /** 列表操作（置顶 / 静音 / 清空记录）：走同一条收件箱 WS；断开时拒绝。 */
  readonly pin: (conversationId: string, pinned: boolean) => Promise<void>;
  readonly mute: (conversationId: string, duration: DmMuteDuration | null) => Promise<void>;
  readonly clearHistory: (conversationId: string) => Promise<void>;
  /** 群置顶（与私信共用上限 5）；断开时拒绝。 */
  readonly pinGroup: (groupId: string, pinned: boolean) => Promise<void>;
  /** 群通知级别（公开群只有 mentions / none，私密群多一档 all）。 */
  readonly setGroupNotify: (groupId: string, notify: GroupNotifyLevel) => Promise<void>;
  /** 群限时静音 1 / 8 小时；null = 取消静音（SIGLA-2293）。 */
  readonly muteGroup: (groupId: string, duration: GroupMuteDuration | null) => Promise<void>;
  /**
   * 群已读上报：按（群, 频道）约 1 秒尾部合并，只发最大的 seq（ADR-0281 §3）。断线时静默丢弃，
   * 下一次停留 / 滚到底会重报，服务端游标只前进。
   */
  readonly markGroupRead: (groupId: string, channelId: string, seq: number) => void;
}

/** `owner` = 连接器所属的登录用户（收件箱按用户各一份），清空记录时要顺手复位他自己的那条会话线程。 */
export function createSocialInboxConnector(
  transport: InboxTransport,
  owner: string,
): SocialInboxConnector {
  let state = INITIAL_INBOX_STATE;
  const listeners = new Set<() => void>();
  let holders = 0;
  let connection: InboxConnection | null = null;
  let readTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingReads = new Map<string, { groupId: string; channelId: string; seq: number }>();

  const request: InboxConnection["request"] = (method, params) => {
    if (connection === null) return Promise.reject(new DmOfflineError());
    return connection.request(method, params);
  };

  const flushGroupReads = () => {
    const reads = [...pendingReads.values()];
    pendingReads.clear();
    for (const read of reads) void request("markGroupRead", read).catch(() => undefined);
  };

  const set = (next: InboxState) => {
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  };

  /**
   * 清空记录（SIGLA-2225 / 2226）：authority 在会话 DO（清空游标），客户端副本跟读——RPC 成功后立刻让已打开的线程
   * 作废增量游标、换一代连接拿按清空游标裁过的 reset，不依赖整页刷新。线程没开着时只作废游标。
   * 清空是本端「看不到任何旧内容」：没送达的终态条目（只在本地）也一起清掉，与撤回 / 清空的口径一致。
   */
  const clearHistory = async (conversationId: string) => {
    await request("clearHistory", { conversationId });
    const store: ConversationStore<ChannelMessageView, number> | null = findConversationStore(
      owner,
      channelConversationKey("dm", conversationId),
    );
    if (store === null) return;
    dropRejectedOutgoing(store);
    resyncConversation(store);
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    retain: () => {
      holders += 1;
      if (holders === 1)
        connection = transport.open(() => state.rev, {
          onFrame: (frame) => set(reduceInboxFrame(state, frame)),
          onConnected: (connected) =>
            set(state.connected === connected ? state : { ...state, connected }),
        });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holders -= 1;
        if (holders === 0) {
          // 收流前把攒着的已读发完（连接还在），再关。
          if (readTimer !== null) {
            clearTimeout(readTimer);
            readTimer = null;
          }
          if (pendingReads.size > 0) flushGroupReads();
          connection?.close();
          connection = null;
        }
      };
    },
    pin: async (conversationId, pinned) => {
      await request(pinned ? "pin" : "unpin", { conversationId, pinned });
    },
    mute: async (conversationId, duration) => {
      await request("mute", { conversationId, duration });
    },
    clearHistory,
    pinGroup: async (groupId, pinned) => {
      await request(pinned ? "pinGroup" : "unpinGroup", { groupId, pinned });
    },
    setGroupNotify: async (groupId, notify) => {
      await request("groupNotify", { groupId, notify });
    },
    muteGroup: async (groupId, duration) => {
      await request("muteGroup", { groupId, duration });
    },
    markGroupRead: (groupId, channelId, seq) => {
      const key = `${groupId}:${channelId}`;
      const existing = pendingReads.get(key);
      pendingReads.set(key, {
        groupId,
        channelId,
        seq: Math.max(seq, existing?.seq ?? 0),
      });
      if (readTimer !== null) return;
      readTimer = setTimeout(() => {
        readTimer = null;
        flushGroupReads();
      }, GROUP_READ_THROTTLE_MS);
    },
  };
}
