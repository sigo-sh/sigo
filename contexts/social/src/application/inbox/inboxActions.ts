// 收件箱的列表操作（ADR-0252 §6，SIGLA-2140）：置顶 / 取消置顶、静音 / 取消静音。都在每用户 SocialInbox DO 上判定并落库，
// 客户端只发意图；置顶上限（5）是服务端不变量。
import {
  DM_MUTE_DURATION_MS,
  DM_MUTE_DURATIONS,
  DM_MUTE_FOREVER_UNTIL,
  DM_PIN_LIMIT,
  type DmMuteDuration,
  type InboxEntryView,
  type InboxRpcError,
} from "../../domain/value-objects/dmProtocol";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";
import { logInboxEntryChange, readInboxEntry } from "./inboxProjection";

export class InboxActionError extends Error {
  readonly code: InboxRpcError;

  constructor(code: InboxRpcError) {
    super(code);
    this.name = "InboxActionError";
    this.code = code;
  }
}

function requireEntry(storage: ChannelStorage, conversationId: string): InboxEntryView {
  const entry = readInboxEntry(storage, conversationId);
  if (entry === null) throw new InboxActionError("NOT_FOUND");
  return entry;
}

/**
 * 置顶 / 取消置顶。已置顶 5 个时再置顶第 6 个 → `PIN_LIMIT`（客户端据此提示上限）；
 * 重复置顶 / 取消是幂等的，不写事件。
 */
export function setInboxPinned(
  storage: ChannelStorage,
  input: {
    readonly conversationId: string;
    readonly pinned: boolean;
    readonly now: string;
    readonly nowMs: number;
  },
): InboxEntryView {
  return storage.transactionSync(() => {
    const entry = requireEntry(storage, input.conversationId);
    if (input.pinned === (entry.pinnedAt !== null)) return entry;
    if (input.pinned) {
      const pinned = storage.sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM inbox_entries WHERE pinned_at IS NOT NULL AND conversation_id <> ?",
          input.conversationId,
        )
        .one().n;
      if (pinned >= DM_PIN_LIMIT) throw new InboxActionError("PIN_LIMIT");
    }
    storage.sql.exec(
      "UPDATE inbox_entries SET pinned_at = ? WHERE conversation_id = ?",
      input.pinned ? input.now : null,
      input.conversationId,
    );
    return logInboxEntryChange(storage, input.conversationId, input.nowMs);
  });
}

/**
 * 隐藏 / 取消隐藏一行（SIGLA-2141 屏蔽联动）：屏蔽时把会话从屏蔽者的列表里藏起来，解除时恢复。
 * 行不存在（还没投递 / 从没发过言）→ null，不建行；重复隐藏保留最早的 hiddenAt，不写事件。
 */
export function setInboxHidden(
  storage: ChannelStorage,
  input: {
    readonly conversationId: string;
    readonly hidden: boolean;
    readonly nowMs: number;
  },
): InboxEntryView | null {
  return storage.transactionSync(() => {
    const entry = readInboxEntry(storage, input.conversationId);
    if (entry === null) return null;
    const hiddenAt = input.hidden ? (entry.hiddenAt ?? new Date(input.nowMs).toISOString()) : null;
    if (hiddenAt === entry.hiddenAt) return entry;
    storage.sql.exec(
      "UPDATE inbox_entries SET hidden_at = ? WHERE conversation_id = ?",
      hiddenAt,
      input.conversationId,
    );
    return logInboxEntryChange(storage, input.conversationId, input.nowMs);
  });
}

/** 静音时长 → 截止时刻（null = 不静音；永久用极大值 ISO）。服务端判定，客户端只传档位。 */
export function mutedUntilOf(duration: DmMuteDuration | null, nowMs: number): string | null {
  if (duration === null) return null;
  if (!DM_MUTE_DURATIONS.includes(duration)) throw new InboxActionError("BAD_REQUEST");
  return duration === "forever"
    ? DM_MUTE_FOREVER_UNTIL
    : new Date(nowMs + DM_MUTE_DURATION_MS[duration]).toISOString();
}

/** 静音 / 取消静音。重复设置同一档是幂等的，不写事件。 */
export function setInboxMuted(
  storage: ChannelStorage,
  input: {
    readonly conversationId: string;
    readonly duration: DmMuteDuration | null;
    readonly nowMs: number;
  },
): InboxEntryView {
  return storage.transactionSync(() => {
    const entry = requireEntry(storage, input.conversationId);
    const mutedUntil = mutedUntilOf(input.duration, input.nowMs);
    if (mutedUntil === entry.mutedUntil) return entry;
    storage.sql.exec(
      "UPDATE inbox_entries SET muted_until = ? WHERE conversation_id = ?",
      mutedUntil,
      input.conversationId,
    );
    return logInboxEntryChange(storage, input.conversationId, input.nowMs);
  });
}
