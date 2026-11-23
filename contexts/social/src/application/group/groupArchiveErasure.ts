// 群消息抹除（ADR-0279 §6，SIGLA-2296）：审核删除、账号注销，以及作者撤回已归档的消息（PRD §D「作者随时可删」）。热窗口软删（比作者撤回多清：提及、引用摘要、置顶快照、
// 别人引用它的摘要）；已归档的先记一笔（读路径立即生效）、标段待重写，由群 DO 闹钟重写 R2 段（见 `groupArchive`）。
import {
  redactGroupArchivedMessages,
  type GroupArchivedMessage,
} from "../../domain/group/groupArchive";
import type { ChannelAudience } from "../../domain/social.types";
import type { GroupMessageView, GroupPinView } from "../../domain/value-objects/groupProtocol";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";
import { groupChannelAudience, groupMessageArchived } from "./groupArchive";
import { enqueueGroupObjectDelete, releaseGroupMessageAttachments } from "./groupMedia";
import { dropGroupMentionsFrom } from "./groupMentionOutbox";
import {
  groupPinsOf,
  groupWritableMemberOf,
  type GroupMessageActionOutcome,
} from "./groupMessageActions";
import { findGroupMessage, groupMessagesReplyingTo } from "./groupMessages";

/** 置顶变了的频道 → 推给分片的最新置顶列表（带受众，分片按它过滤连接）。 */
function pinListsOf(storage: ChannelStorage, channelIds: readonly string[]) {
  return [...new Set(channelIds)].map((channelId) => ({
    channelId,
    audience: groupChannelAudience(storage, channelId),
    pins: groupPinsOf(storage, channelId),
  }));
}

/** 热窗口里的一条按抹除口径清掉（比作者撤回多清：提及、它自己的引用摘要、置顶快照、别人引用它的摘要）。 */
function eraseHotMessage(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
  now: string,
): boolean {
  const changed = storage.sql
    .exec<{ seq: number }>(
      `UPDATE group_messages SET body = NULL, card_payload_json = NULL, mentions_json = NULL, cashtags_json = NULL, reply_preview = NULL,
  moderation = 'removed', deleted_at = COALESCE(deleted_at, ?)
WHERE channel_id = ? AND seq = ? RETURNING seq`,
      now,
      channelId,
      seq,
    )
    .toArray();
  if (changed.length === 0) return false;
  storage.sql.exec(
    "DELETE FROM group_message_reactions WHERE channel_id = ? AND seq = ?",
    channelId,
    seq,
  );
  releaseGroupMessageAttachments(storage, channelId, seq, now);
  storage.sql.exec(
    "UPDATE group_messages SET reply_preview = NULL, reply_deleted = 1 WHERE channel_id = ? AND reply_to_seq = ?",
    channelId,
    seq,
  );
  return true;
}

/** 已归档的一条：记抹除、标段待重写、图片元数据删掉并把对象交给删除 outbox（会话读立即 404）。 */
function eraseArchivedMessage(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
  now: string,
): void {
  storage.sql.exec(
    "INSERT INTO group_archive_erasures (channel_id, seq, erased_at) VALUES (?, ?, ?) ON CONFLICT (channel_id, seq) DO NOTHING",
    channelId,
    seq,
    now,
  );
  // 它所在的段要重写；之后的段里可能有引用它的消息（引用摘要里有它的原文），一并重写。
  storage.sql.exec(
    "UPDATE group_archive_segments SET dirty_rev = dirty_rev + 1 WHERE channel_id = ? AND last_seq >= ?",
    channelId,
    seq,
  );
  releaseArchivedAttachments(storage, "channel_id = ? AND seq = ?", [channelId, seq], now);
  // 热窗口里引用它的那些：摘要里有它的原文。
  storage.sql.exec(
    "UPDATE group_messages SET reply_preview = NULL, reply_deleted = 1 WHERE channel_id = ? AND reply_to_seq = ?",
    channelId,
    seq,
  );
}

function releaseArchivedAttachments(
  storage: ChannelStorage,
  where: string,
  bindings: readonly (string | number)[],
  now: string,
): void {
  for (const row of storage.sql
    .exec<{ object_key: string }>(
      `SELECT object_key FROM group_archived_attachments WHERE ${where}`,
      ...bindings,
    )
    .toArray())
    enqueueGroupObjectDelete(storage, row.object_key, now);
  storage.sql.exec(`DELETE FROM group_archived_attachments WHERE ${where}`, ...bindings);
}

/** 抹除后要推给在线连接的变化（只含热窗口里的；已归档的由下次补拉读到墓碑）。 */
export interface GroupErasureOutcome {
  readonly changes: readonly {
    readonly message: GroupMessageView;
    readonly audience: ChannelAudience;
  }[];
  /** 置顶列表变了的频道（置顶快照里有被抹的正文）。 */
  readonly pinChannels: readonly {
    readonly channelId: string;
    readonly audience: ChannelAudience;
    readonly pins: readonly GroupPinView[];
  }[];
}

/** 一条消息被抹后，要刷新的热窗口视图：它自己 + 引用它的。 */
function changedViewsOf(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
): GroupMessageView[] {
  const self = findGroupMessage(storage, channelId, seq);
  return [...(self === null ? [] : [self]), ...groupMessagesReplyingTo(storage, channelId, seq)];
}

function dropPins(
  storage: ChannelStorage,
  where: string,
  ...bindings: (string | number)[]
): string[] {
  return storage.sql
    .exec<{ channel_id: string }>(
      `DELETE FROM group_pins WHERE ${where} RETURNING channel_id`,
      ...bindings,
    )
    .toArray()
    .map((row) => row.channel_id);
}

/**
 * 抹除一条消息（审核删除，ADR-0279 §6）：热窗口软删；已归档（含正在封的段）先记抹除，读路径立即生效，
 * 闹钟再重写段。序号不存在 = null。
 */
export function eraseGroupMessage(
  storage: ChannelStorage,
  input: { readonly channelId: string; readonly seq: number; readonly now: string },
): GroupErasureOutcome | null {
  return storage.transactionSync((): GroupErasureOutcome | null => {
    const [channel] = storage.sql
      .exec<{ last_seq: number }>(
        "SELECT last_seq FROM group_channels WHERE channel_id = ?",
        input.channelId,
      )
      .toArray();
    if (channel === undefined || !Number.isSafeInteger(input.seq)) return null;
    if (input.seq < 1 || input.seq > channel.last_seq) return null;
    if (groupMessageArchived(storage, input.channelId, input.seq))
      eraseArchivedMessage(storage, input.channelId, input.seq, input.now);
    const hot = eraseHotMessage(storage, input.channelId, input.seq, input.now);
    const pinChannels = dropPins(storage, "channel_id = ? AND seq = ?", input.channelId, input.seq);
    const audience = groupChannelAudience(storage, input.channelId);
    return {
      changes: hot
        ? changedViewsOf(storage, input.channelId, input.seq).map((message) => ({
            message,
            audience,
          }))
        : [],
      pinChannels: pinListsOf(storage, pinChannels),
    };
  });
}

/**
 * 抹除某个用户在本群的全部消息与图片（账号注销）：热窗口逐条软删；已归档的记一条「按发送者」抹除、全部段标待重写
 *（读路径立即按发送者过滤），他的归档图片立即交给删除 outbox；还没投出的提及（预览里有正文）一并丢掉。幂等。
 */
export function eraseGroupUser(
  storage: ChannelStorage,
  input: { readonly userId: string; readonly now: string },
): GroupErasureOutcome {
  return storage.transactionSync((): GroupErasureOutcome => {
    const hotRows = storage.sql
      .exec<{ channel_id: string; seq: number }>(
        "SELECT channel_id, seq FROM group_messages WHERE sender_id = ? ORDER BY channel_id, seq",
        input.userId,
      )
      .toArray();
    const touched: { channelId: string; seq: number }[] = [];
    for (const row of hotRows)
      if (eraseHotMessage(storage, row.channel_id, row.seq, input.now))
        touched.push({ channelId: row.channel_id, seq: row.seq });
    // 别人引用他的消息（引用目标可能已归档）：摘要里有他的原文。
    storage.sql.exec(
      "UPDATE group_messages SET reply_preview = NULL, reply_deleted = 1 WHERE reply_sender_id = ?",
      input.userId,
    );
    const hasSegments =
      storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM group_archive_segments").one().n >
      0;
    if (hasSegments) {
      storage.sql.exec(
        "INSERT INTO group_archive_erased_senders (user_id, erased_at) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING",
        input.userId,
        input.now,
      );
      storage.sql.exec("UPDATE group_archive_segments SET dirty_rev = dirty_rev + 1");
    }
    releaseArchivedAttachments(storage, "sender_id = ?", [input.userId], input.now);
    // 还没随消息发出的上传票据：对象（若已写）一并删。
    for (const row of storage.sql
      .exec<{ object_key: string }>(
        "SELECT object_key FROM group_media_uploads WHERE user_id = ?",
        input.userId,
      )
      .toArray())
      enqueueGroupObjectDelete(storage, row.object_key, input.now);
    storage.sql.exec("DELETE FROM group_media_uploads WHERE user_id = ?", input.userId);
    dropGroupMentionsFrom(storage, input.userId);
    const pinChannels = dropPins(storage, "sender_id = ?", input.userId);
    const changes = new Map<string, { message: GroupMessageView; audience: ChannelAudience }>();
    for (const { channelId, seq } of touched) {
      const audience = groupChannelAudience(storage, channelId);
      for (const message of changedViewsOf(storage, channelId, seq))
        changes.set(`${channelId}:${message.seq}`, { message, audience });
    }
    return { changes: [...changes.values()], pinChannels: pinListsOf(storage, pinChannels) };
  });
}

/** 这条已归档消息是否已被抹过（还没重写进段的按序号 / 按发送者记录）。 */
function archivedErasurePending(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
  senderId: string,
): boolean {
  return (
    storage.sql
      .exec<{ n: number }>(
        `SELECT (SELECT COUNT(*) FROM group_archive_erasures WHERE channel_id = ? AND seq = ?)
  + (SELECT COUNT(*) FROM group_archive_erased_senders WHERE user_id = ?) AS n`,
        channelId,
        seq,
        senderId,
      )
      .one().n > 0
  );
}

/** 归档记录 → 撤回后的墓碑视图（正文 / 卡片 / 提及 / 图片 / 表情全清）。 */
function archivedTombstoneOf(record: GroupArchivedMessage, now: string): GroupMessageView {
  const [redacted] = redactGroupArchivedMessages([record], {
    seqs: new Map([[record.seq, now]]),
    senders: new Map(),
  }).records;
  const { moderation: _moderation, attachments: _attachments, ...view } = redacted ?? record;
  return { ...view, attachments: [] };
}

/**
 * 作者撤回一条已归档的消息（PRD §D「作者随时可删」）：复用抹除通路——记抹除（读路径立即生效）、标段待重写、
 * 图片交给删除 outbox；置顶快照保留（与热窗口撤回同口径）。热窗口里已没有这一行时，归属按壳从 R2 段读出的
 * `record` 判；正在封的段（行还在热窗口）按热窗口行判。
 */
export function unsendArchivedGroupMessage(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly channelId: string;
    readonly seq: number;
    readonly record: GroupArchivedMessage | null;
    readonly now: string;
  },
): GroupMessageActionOutcome {
  return storage.transactionSync((): GroupMessageActionOutcome => {
    const context = groupWritableMemberOf(storage, input.userId, input.channelId);
    if (typeof context === "string") return { ok: false, error: context };
    if (!groupMessageArchived(storage, input.channelId, input.seq))
      return { ok: false, error: "MESSAGE_NOT_FOUND" };
    const hot = findGroupMessage(storage, input.channelId, input.seq);
    const record =
      input.record !== null &&
      input.record.channelId === input.channelId &&
      input.record.seq === input.seq
        ? input.record
        : null;
    const target = hot ?? record;
    if (
      target === null ||
      target.deletedAt !== null ||
      archivedErasurePending(storage, input.channelId, input.seq, target.senderId)
    )
      return { ok: false, error: "MESSAGE_NOT_FOUND" };
    if (target.senderId !== input.userId) return { ok: false, error: "NOT_SENDER" };
    eraseArchivedMessage(storage, input.channelId, input.seq, input.now);
    eraseHotMessage(storage, input.channelId, input.seq, input.now);
    const message =
      hot !== null
        ? findGroupMessage(storage, input.channelId, input.seq)
        : record === null
          ? null
          : archivedTombstoneOf(record, input.now);
    if (message === null) return { ok: false, error: "MESSAGE_NOT_FOUND" };
    return {
      ok: true,
      audience: context.audience,
      message,
      related: groupMessagesReplyingTo(storage, input.channelId, input.seq),
    };
  });
}
