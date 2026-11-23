// 群消息动作（SIGLA-2292，PRD §D）：编辑、删除、表情、置顶 / 取消置顶，全部跑在群 DO 的 `ChannelStorage` 上，
// 与发送同一套现场判定（角色 / 受众 / 归档都在群 DO 里现查，不信票据快照）。结果用联合类型，DO RPC 边界上不抛自定义错误。
//
// 与私信的差异（PRD §D 明文）：
//  * 删除：作者**随时**可删自己的消息（不设 15 分钟窗口），软删留墓碑；
//  * 编辑：作者、文字、15 分钟内；正文重新过发送规则（R5–R10 随 SIGLA-2302 / 2303 接入，这里先过正文长度）；
//  * 表情：每条至多 20 种、每人每种一次；访客只看计数（读路径给 `userIds`，写路径要求成员）；
//  * 置顶：moderator 及以上，每频道 ≤ 50 条，置顶表存消息快照（原消息删 / 归档后照常）。
// 归档群一律只读（编辑 / 删除 / 表情 / 置顶都拒 `GROUP_ARCHIVED`）；置顶列表读不拦归档。
// 已归档到 R2 的消息（超过 72 小时，SIGLA-2296）只读：编辑 / 表情拒 `MESSAGE_ARCHIVED`，置顶照常（置顶表存快照）；
// 撤回在这里也回 `MESSAGE_ARCHIVED`，由群 DO 读出归档记录后改走 `unsendArchivedGroupMessage`（抹除通路）。
import { normalizeGroupCashtags } from "../../domain/cashtags";
import { canReadGroupChannel } from "../../domain/group/groupChannels";
import { groupLinkEntitiesOf } from "../../domain/group/groupLinks";
import { normalizeGroupMentions } from "../../domain/group/groupMentions";
import { normalizeGroupReactionEmoji } from "../../domain/group/groupReactions";
import { isGroupStaff } from "../../domain/group/groupRoles";
import { groupContentDenialOf } from "../../domain/group/groupSendRules";
import type { ChannelAudience, ChannelPostPolicy, GroupRole } from "../../domain/social.types";
import {
  GROUP_PIN_LIMIT,
  GROUP_REACTION_KIND_LIMIT,
  groupEditWindowOpen,
  type GroupMessageView,
  type GroupPinView,
  type GroupRpcError,
} from "../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";
import { groupMessageArchived } from "./groupArchive";
import { groupMemberRole, groupReaderOf, readGroupProfileRow } from "./groupAuthority";
import { releaseGroupMessageAttachments } from "./groupMedia";
import {
  findGroupMessage,
  groupBodyOf,
  groupMessagesReplyingTo,
  normalizeGroupBody,
} from "./groupMessages";
import { groupContentFactsOf, groupLinksJsonOf } from "./groupModerationSettings";
import { groupMemberSendStateOf } from "./groupSendState";

export type GroupMessageActionOutcome =
  | {
      readonly ok: true;
      readonly message: GroupMessageView;
      readonly audience: ChannelAudience;
      /** 实际改到了吗（幂等的表情加 / 取消 = false：不广播变更帧）。 */
      readonly changed?: boolean;
      /** 因这次变更需要一并刷新的其它消息（删原消息 → 引用它的那些）。 */
      readonly related?: readonly GroupMessageView[];
    }
  | { readonly ok: false; readonly error: GroupRpcError };

export type GroupPinOutcome =
  | {
      readonly ok: true;
      readonly pins: readonly GroupPinView[];
      readonly audience: ChannelAudience;
    }
  | { readonly ok: false; readonly error: GroupRpcError };

interface ChannelRow extends SqlRow {
  readonly audience: ChannelAudience;
  readonly post_policy: ChannelPostPolicy;
}

function channelOf(storage: ChannelStorage, channelId: string): ChannelRow | null {
  return (
    storage.sql
      .exec<ChannelRow>(
        "SELECT audience, post_policy FROM group_channels WHERE channel_id = ? AND deleted_at IS NULL",
        channelId,
      )
      .toArray()[0] ?? null
  );
}

export interface GroupWriteContext {
  readonly role: GroupRole;
  readonly audience: ChannelAudience;
}

/**
 * 能写这个频道的成员（编辑 / 删除 / 表情共用）：群不存在或频道不存在 → `CHANNEL_NOT_FOUND`；
 * 归档群 → `GROUP_ARCHIVED`；不是成员或读不到这个频道（staff 频道 + 普通成员）→ `NOT_MEMBER`。
 */
export function groupWritableMemberOf(
  storage: ChannelStorage,
  userId: string,
  channelId: string,
): GroupWriteContext | GroupRpcError {
  const profile = readGroupProfileRow(storage);
  const channel = channelOf(storage, channelId);
  if (profile === null || channel === null) return "CHANNEL_NOT_FOUND";
  if (profile.archived_at !== null) return "GROUP_ARCHIVED";
  const role = groupMemberRole(storage, userId);
  if (role === null) return "NOT_MEMBER";
  if (!canReadGroupChannel({ kind: "member", role }, channel.audience)) return "NOT_MEMBER";
  return { role, audience: channel.audience };
}

function isRpcError(value: GroupWriteContext | GroupRpcError): value is GroupRpcError {
  return typeof value === "string";
}

/** 自己的、还活着的这条；不存在 / 已删 → `MESSAGE_NOT_FOUND`，别人的 → `NOT_SENDER`。 */
function ownMessageOf(
  storage: ChannelStorage,
  userId: string,
  channelId: string,
  seq: number,
): GroupMessageView | GroupRpcError {
  if (!Number.isSafeInteger(seq) || seq < 1) return "BAD_REQUEST";
  if (groupMessageArchived(storage, channelId, seq)) return "MESSAGE_ARCHIVED";
  const message = findGroupMessage(storage, channelId, seq);
  if (message === null || message.deletedAt !== null) return "MESSAGE_NOT_FOUND";
  if (message.senderId !== userId) return "NOT_SENDER";
  return message;
}

/** 编辑自己 15 分钟内发的一条文字消息（PRD §D）。 */
export function editGroupMessage(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly channelId: string;
    readonly seq: number;
    readonly body: unknown;
    /** 编辑后的 mention / cashtag（形状同 `send`，SIG-255）。缺省 = 清空（老客户端不传即按无实体落库）。 */
    readonly mentions?: unknown;
    readonly cashtags?: unknown;
    readonly now: string;
    readonly nowMs: number;
    /** 运营人员的目录 ID（ADR-0283 §6，SIGLA-2312）。 */
    readonly operatorId?: string;
  },
): GroupMessageActionOutcome {
  return storage.transactionSync((): GroupMessageActionOutcome => {
    const context = groupWritableMemberOf(storage, input.userId, input.channelId);
    if (isRpcError(context)) return { ok: false, error: context };
    const message = ownMessageOf(storage, input.userId, input.channelId, input.seq);
    if (typeof message === "string") return { ok: false, error: message };
    // 分享卡片不可编辑（PRD §D：只有文字消息能改字节）。
    if (message.kind === "card") return { ok: false, error: "INVALID_BODY" };
    const body = normalizeGroupBody(input.body);
    if (body === null) return { ok: false, error: "INVALID_BODY" };
    if (!groupEditWindowOpen(message.createdAt, input.nowMs))
      return { ok: false, error: "EDIT_WINDOW_CLOSED" };
    // 缺省 = 无实体（与私信同一口径，SIG-255）：老客户端不传实体就按无实体落库，不保留旧区间。
    // 带了实体：与发送同一套校验——区间按 trim 后的正文判，非法形状 / 越界 / 重叠整条拒收。
    const profile = readGroupProfileRow(storage);
    const normalizedMentions =
      input.mentions === undefined
        ? ({ ok: true, mentions: [] } as const)
        : normalizeGroupMentions(body, input.mentions, context.role, {
            operator: typeof input.operatorId === "string" && input.operatorId !== "",
            restrictedToOperator:
              profile === null || profile.origin !== "user" || profile.official === 1,
          });
    if (!normalizedMentions.ok) return normalizedMentions;
    const normalizedCashtags =
      input.cashtags === undefined
        ? ({ ok: true, cashtags: [] } as const)
        : normalizeGroupCashtags(body, input.cashtags);
    if (!normalizedCashtags.ok) return normalizedCashtags;
    const mentions = normalizedMentions.mentions;
    const cashtags = normalizedCashtags.cashtags;
    // 编辑同样要过正文规则（R6–R10）：否则「先发无害正文、再改成钓鱼链接」就绕过了发送规则。
    const sendState = groupMemberSendStateOf(storage, input.userId, input.nowMs);
    const content = groupContentFactsOf(storage, { text: body, mentions });
    const contentDenial = groupContentDenialOf(
      content,
      context.role,
      sendState?.trustTier ?? "new",
      typeof input.operatorId === "string" && input.operatorId !== "",
    );
    if (contentDenial !== null) return { ok: false, error: contentDenial };
    storage.sql.exec(
      "UPDATE group_messages SET body = ?, edited_at = ?, mentions_json = ?, cashtags_json = ?, links_json = ? WHERE channel_id = ? AND seq = ?",
      body,
      input.now,
      mentions.length === 0 ? null : JSON.stringify(mentions),
      cashtags.length === 0 ? null : JSON.stringify(cashtags),
      groupLinksJsonOf(groupLinkEntitiesOf(body)),
      input.channelId,
      message.seq,
    );
    return {
      ok: true,
      audience: context.audience,
      message: findGroupMessage(storage, input.channelId, message.seq)!,
    };
  });
}

/** 删除自己的一条（随时可删，PRD §D）：清正文、删掉这条上的表情，留墓碑。置顶快照保留。 */
export function unsendGroupMessage(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly channelId: string;
    readonly seq: number;
    readonly now: string;
  },
): GroupMessageActionOutcome {
  return storage.transactionSync((): GroupMessageActionOutcome => {
    const context = groupWritableMemberOf(storage, input.userId, input.channelId);
    if (isRpcError(context)) return { ok: false, error: context };
    const message = ownMessageOf(storage, input.userId, input.channelId, input.seq);
    if (typeof message === "string") return { ok: false, error: message };
    storage.sql.exec(
      "UPDATE group_messages SET body = NULL, card_payload_json = NULL, deleted_at = ? WHERE channel_id = ? AND seq = ?",
      input.now,
      input.channelId,
      message.seq,
    );
    storage.sql.exec(
      "DELETE FROM group_message_reactions WHERE channel_id = ? AND seq = ?",
      input.channelId,
      message.seq,
    );
    // 引用它的那些记下「原消息已删除」（它日后归档出热窗口，引用方仍知道）。
    storage.sql.exec(
      "UPDATE group_messages SET reply_deleted = 1 WHERE channel_id = ? AND reply_to_seq = ?",
      input.channelId,
      message.seq,
    );
    // 图片随消息删除（PRD §E）：附件行删掉、对象进删除 outbox，由群 DO alarm 删 R2。
    releaseGroupMessageAttachments(storage, input.channelId, message.seq, input.now);
    return {
      ok: true,
      audience: context.audience,
      message: findGroupMessage(storage, input.channelId, message.seq)!,
      // 引用这条的那些消息的 `replyTo.deleted` 变了：一起推，不然对方屏上还显示旧摘要。
      related: groupMessagesReplyingTo(storage, input.channelId, message.seq),
    };
  });
}

/** 加 / 取消一条表情（PRD §D）：成员才能点，幂等，每条至多 20 种。 */
export function reactToGroupMessage(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly channelId: string;
    readonly seq: number;
    readonly emoji: unknown;
    readonly active: boolean;
    readonly now: string;
  },
): GroupMessageActionOutcome {
  const emoji = normalizeGroupReactionEmoji(input.emoji);
  return storage.transactionSync((): GroupMessageActionOutcome => {
    const context = groupWritableMemberOf(storage, input.userId, input.channelId);
    if (isRpcError(context)) return { ok: false, error: context };
    if (emoji === null) return { ok: false, error: "INVALID_EMOJI" };
    if (!Number.isSafeInteger(input.seq) || input.seq < 1)
      return { ok: false, error: "BAD_REQUEST" };
    if (groupMessageArchived(storage, input.channelId, input.seq))
      return { ok: false, error: "MESSAGE_ARCHIVED" };
    const message = findGroupMessage(storage, input.channelId, input.seq);
    if (message === null || message.deletedAt !== null)
      return { ok: false, error: "MESSAGE_NOT_FOUND" };
    const mine = storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM group_message_reactions WHERE channel_id = ? AND seq = ? AND user_id = ? AND emoji = ?",
        input.channelId,
        message.seq,
        input.userId,
        emoji,
      )
      .one().n;
    if ((input.active && mine > 0) || (!input.active && mine === 0))
      return { ok: true, audience: context.audience, message, changed: false };
    if (input.active) {
      const kinds = storage.sql
        .exec<{ n: number }>(
          "SELECT COUNT(DISTINCT emoji) AS n FROM group_message_reactions WHERE channel_id = ? AND seq = ?",
          input.channelId,
          message.seq,
        )
        .one().n;
      if (kinds >= GROUP_REACTION_KIND_LIMIT) return { ok: false, error: "REACTION_LIMIT" };
      storage.sql.exec(
        "INSERT INTO group_message_reactions (channel_id, seq, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)",
        input.channelId,
        message.seq,
        input.userId,
        emoji,
        input.now,
      );
    } else {
      storage.sql.exec(
        "DELETE FROM group_message_reactions WHERE channel_id = ? AND seq = ? AND user_id = ? AND emoji = ?",
        input.channelId,
        message.seq,
        input.userId,
        emoji,
      );
    }
    return {
      ok: true,
      audience: context.audience,
      message: findGroupMessage(storage, input.channelId, message.seq)!,
    };
  });
}

/**
 * 某频道当前的置顶列表（不判读者：调用方已判过，或要推给有连接的分片）。
 * `archived` / `deleted` 由这里按群 DO 的事实下发（SIGLA-2329，客户端不推算）：原消息已（或正在）归档进 R2 /
 * 原消息已被撤回或删除。快照正文照常给（置顶表存快照），删除态由壳换成「Message deleted」。
 */
export function groupPinsOf(storage: ChannelStorage, channelId: string): readonly GroupPinView[] {
  return storage.sql
    .exec<{
      seq: number;
      message_id: string;
      sender_id: string;
      body: string | null;
      message_created_at: string;
      pinned_at: string;
      archived: number;
      deleted: number;
      image_count: number;
    }>(
      `SELECT p.seq, p.message_id, p.sender_id, p.body, p.message_created_at, p.pinned_at,
         EXISTS (SELECT 1 FROM group_archive_segments s
           WHERE s.channel_id = p.channel_id AND p.seq BETWEEN s.first_seq AND s.last_seq) AS archived,
         COALESCE((SELECT m.deleted_at IS NOT NULL FROM group_messages m
           WHERE m.channel_id = p.channel_id AND m.seq = p.seq), 0) AS deleted,
         (SELECT COUNT(*) FROM group_message_attachments a
           WHERE a.channel_id = p.channel_id AND a.seq = p.seq) AS image_count
       FROM group_pins p WHERE p.channel_id = ? ORDER BY p.pinned_at DESC, p.seq DESC`,
      channelId,
    )
    .toArray()
    .map((row) => ({
      seq: row.seq,
      messageId: row.message_id,
      senderId: row.sender_id,
      body: groupBodyOf(row.body),
      messageCreatedAt: row.message_created_at,
      pinnedAt: row.pinned_at,
      archived: row.archived === 1,
      deleted: row.deleted === 1,
      imageCount: row.image_count,
    }));
}

/**
 * 置顶 / 取消置顶（PRD §D）：moderator 及以上，每频道 ≤ 50 条，置顶表存快照。
 * 目标消息不存在或已删 → `MESSAGE_NOT_FOUND`；已置顶再置顶幂等（不动置顶时刻）。
 */
export function setGroupPin(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly channelId: string;
    readonly seq: number;
    readonly pinned: boolean;
    readonly now: string;
  },
): GroupPinOutcome {
  return storage.transactionSync((): GroupPinOutcome => {
    const profile = readGroupProfileRow(storage);
    const channel = channelOf(storage, input.channelId);
    if (profile === null || channel === null) return { ok: false, error: "CHANNEL_NOT_FOUND" };
    if (profile.archived_at !== null) return { ok: false, error: "GROUP_ARCHIVED" };
    const role = groupMemberRole(storage, input.userId);
    if (role === null) return { ok: false, error: "NOT_MEMBER" };
    if (!isGroupStaff(role)) return { ok: false, error: "FORBIDDEN" };
    if (!Number.isSafeInteger(input.seq) || input.seq < 1)
      return { ok: false, error: "BAD_REQUEST" };
    const audience = channel.audience;
    if (!input.pinned) {
      storage.sql.exec(
        "DELETE FROM group_pins WHERE channel_id = ? AND seq = ?",
        input.channelId,
        input.seq,
      );
      return { ok: true, audience, pins: groupPinsOf(storage, input.channelId) };
    }
    const message = findGroupMessage(storage, input.channelId, input.seq);
    if (message === null || message.deletedAt !== null)
      return { ok: false, error: "MESSAGE_NOT_FOUND" };
    const already = storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM group_pins WHERE channel_id = ? AND seq = ?",
        input.channelId,
        message.seq,
      )
      .one().n;
    if (already === 0) {
      const count = storage.sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM group_pins WHERE channel_id = ?",
          input.channelId,
        )
        .one().n;
      if (count >= GROUP_PIN_LIMIT) return { ok: false, error: "PIN_LIMIT" };
      storage.sql.exec(
        `INSERT INTO group_pins (channel_id, seq, message_id, sender_id, body, message_created_at, pinned_at, pinned_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        input.channelId,
        message.seq,
        message.id,
        message.senderId,
        message.body,
        message.createdAt,
        input.now,
        input.userId,
      );
    }
    return { ok: true, audience, pins: groupPinsOf(storage, input.channelId) };
  });
}

/** 置顶列表读（任何能读这个频道的人，含访客；归档群照常）。读不到 → null。 */
export function groupPinsFor(
  storage: ChannelStorage,
  input: { readonly userId: string | null; readonly channelId: string },
): readonly GroupPinView[] | null {
  const reader = groupReaderOf(storage, input.userId);
  const channel = channelOf(storage, input.channelId);
  if (reader === null || channel === null) return null;
  if (!canReadGroupChannel(reader, channel.audience)) return null;
  return groupPinsOf(storage, input.channelId);
}
