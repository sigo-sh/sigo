// 私信消息操作（ADR-0252 §5 / §12，SIGLA-2139）：15 分钟内编辑 / 撤回（服务端判定时限）、加 / 取消表情。
// 与发送同一层用例：全部跑在会话 DO 的 `ChannelStorage` 上，同事务写消息 / 表情与 fan-out outbox。
import { dmEntitiesForBody, normalizeDmEntities } from "../../domain/dm/dmEntities";
import { foldDmMessageForViewer } from "../../domain/dm/dmModerationView";
import { dmSecretBlockMessage } from "../../domain/dm/dmSecretScan";
import { dmMessageActionOpen, normalizeDmReactionEmoji } from "../../domain/dm/messageActions";
import type { UserId } from "../../domain/social.types";
import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";
import {
  editChannelMessageInTransaction,
  findChannelMessageBySeq,
  setChannelMessageReactionInTransaction,
  unsendChannelMessageInTransaction,
} from "../sync/channelSync";
import {
  directConversationWriteError,
  directMemberOf,
  directMemberSuspended,
  DmError,
  enqueueInboxUpdates,
  normalizeDmBody,
  type DmMember,
} from "./directConversation";

/** 只能改 / 撤回自己的、未撤回的那条：别人的 → NOT_SENDER；不存在 / 已撤回 → MESSAGE_NOT_FOUND。 */
function requireOwnMessage(
  storage: ChannelStorage,
  userId: UserId,
  seq: number,
): ChannelMessageView {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new DmError("BAD_REQUEST");
  const message = findChannelMessageBySeq(storage, seq);
  // 运营删除的消息对作者也只是墓碑（SIGLA-2344）：不能再改 / 撤回。
  if (message === null || message.deletedAt !== null || message.moderation === "removed")
    throw new DmError("MESSAGE_NOT_FOUND");
  if (message.senderId !== userId) throw new DmError("NOT_SENDER");
  return message;
}

function requireMember(storage: ChannelStorage, userId: UserId): DmMember {
  const member = directMemberOf(storage, userId);
  if (member === null) throw new DmError("NOT_MEMBER");
  return member;
}

/**
 * 编辑自己 15 分钟内发的一条（SIGLA-2139）。时限在服务端判定（`EDIT_WINDOW_CLOSED`）；对端下一次增量帧看到 `editedAt`，
 * 若它正好是最后一条，收件箱预览同事务经 outbox 改写。请求未接受时发的那一条也能改（触发器只拦插入，不改写）。
 */
export function editDirectMessage(
  storage: ChannelStorage,
  input: {
    readonly userId: UserId;
    readonly seq: number;
    readonly body: unknown;
    /** 编辑后的 entity（SIG-249）；缺省 = 只按新正文重算外链。 */
    readonly entities?: unknown;
    readonly now: string;
    readonly nowMs: number;
  },
): ChannelMessageView {
  const body = normalizeDmBody(input.body);
  if (dmSecretBlockMessage(body)) throw new DmError("SECRET_IN_MESSAGE");
  return storage.transactionSync(() => {
    const member = requireMember(storage, input.userId);
    if (directMemberSuspended(member, input.nowMs)) throw new DmError("DM_SUSPENDED");
    const writeError = directConversationWriteError(storage);
    if (writeError !== null) throw new DmError(writeError);
    const message = requireOwnMessage(storage, input.userId, input.seq);
    if (!dmMessageActionOpen(message.createdAt, input.nowMs))
      throw new DmError("EDIT_WINDOW_CLOSED");
    const checked = normalizeDmEntities(
      body,
      input.entities,
      storage.sql
        .exec<{ user_id: string }>("SELECT user_id FROM members")
        .toArray()
        .map((row) => row.user_id),
    );
    if (!checked.ok) throw new DmError(checked.error);
    const edited = editChannelMessageInTransaction(storage, {
      seq: message.seq,
      body,
      editedAt: input.now,
      entities: dmEntitiesForBody(body, checked.entities),
    });
    enqueueInboxUpdates(storage, null, input.nowMs);
    return edited;
  });
}

/**
 * 撤回自己 15 分钟内发的一条（SIGLA-2139）：清正文与卡片快照、留墓碑、删掉这条上的表情；双方收件箱预览经 outbox
 * 改写为「消息已撤回」。屏蔽期间也允许——撤回是清除，不是新的投递。
 */
export function unsendDirectMessage(
  storage: ChannelStorage,
  input: {
    readonly userId: UserId;
    readonly seq: number;
    readonly now: string;
    readonly nowMs: number;
  },
): ChannelMessageView {
  return storage.transactionSync(() => {
    requireMember(storage, input.userId);
    const message = requireOwnMessage(storage, input.userId, input.seq);
    if (!dmMessageActionOpen(message.createdAt, input.nowMs))
      throw new DmError("UNSEND_WINDOW_CLOSED");
    const unsent = unsendChannelMessageInTransaction(storage, {
      seq: message.seq,
      deletedAt: input.now,
    });
    enqueueInboxUpdates(storage, null, input.nowMs);
    return unsent;
  });
}

/**
 * 加 / 取消一条表情（SIGLA-2139）。双方都能对任一未撤回的消息加；幂等（同一 emoji 每人一条）。
 * 表情不改变列表预览，不写 outbox；变更经会话增量帧（消息 version）同步给两壳。
 */
export function reactToDirectMessage(
  storage: ChannelStorage,
  input: {
    readonly userId: UserId;
    readonly seq: number;
    readonly emoji: unknown;
    readonly active: boolean;
    readonly now: string;
  },
): ChannelMessageView {
  const emoji = normalizeDmReactionEmoji(input.emoji);
  if (emoji === null) throw new DmError("INVALID_EMOJI");
  return storage.transactionSync(() => {
    const member = requireMember(storage, input.userId);
    if (directMemberSuspended(member, Date.parse(input.now))) throw new DmError("DM_SUSPENDED");
    const writeError = directConversationWriteError(storage);
    if (writeError !== null) throw new DmError(writeError);
    if (!Number.isSafeInteger(input.seq) || input.seq < 1) throw new DmError("BAD_REQUEST");
    const message = findChannelMessageBySeq(storage, input.seq);
    if (
      message === null ||
      message.deletedAt !== null ||
      foldDmMessageForViewer(message, input.userId) !== message
    )
      throw new DmError("MESSAGE_NOT_FOUND");
    return setChannelMessageReactionInTransaction(storage, {
      seq: message.seq,
      userId: input.userId,
      emoji,
      active: input.active,
      now: input.now,
    });
  });
}
