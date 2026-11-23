// 私信会话 DO 的用例（ADR-0252 §12 / §13，SIGLA-2134），跑在 SocialDirectConversation DO 的 `ChannelStorage` 上：
// 初始化成员、发送、已读，以及与每次变更同事务写入的 fan-out outbox。发送路径零 D1 读——成员与屏蔽都在 DO 里。
import { directPeerOf, type DirectPair } from "../../domain/dm/directConversation";
import { dmCardPreviewOf, parseDmCard, type DmCardInput } from "../../domain/dm/dmCard";
import type { DmEntryMode } from "../../domain/dm/dmEligibility";
import { dmEntitiesForBody, normalizeDmEntities } from "../../domain/dm/dmEntities";
import {
  DM_IMAGE_ONLY_BODY,
  DM_MAX_IMAGES,
  DM_MEDIA_UPLOAD_TTL_MS,
  isDmImageOnlyBody,
  normalizeDmImageDimension,
  type DmImageMime,
} from "../../domain/dm/dmMedia";
import { dmSecretBlockMessage } from "../../domain/dm/dmSecretScan";
import {
  containsExternalLink,
  requestFolderOf,
  type DmRequestSpamSignal,
} from "../../domain/dm/requestPolicy";
import type { ChannelKind, UserId } from "../../domain/social.types";
import { MESSAGE_BODY_MAX_LENGTH, MESSAGE_PREVIEW_MAX_LENGTH } from "../../domain/socialRules";
import { socialSuspensionActive } from "../../domain/socialSettings";
import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import type {
  ConversationInboxUpdate,
  DmMemberStatus,
  DmRpcError,
  DmSendMode,
  DmSendParams,
} from "../../domain/value-objects/dmProtocol";
import { readChannelHead } from "../../infrastructure/sqlite/channelHead";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";
import {
  appendChannelMessageInTransaction,
  channelMessagesBetweenSeqs,
  findChannelMessageById,
  findChannelMessageBySeq,
  insertChannelMessageAttachmentInTransaction,
  setChannelMessageModerationInTransaction,
} from "../sync/channelSync";
import { enqueueDmFanout } from "./fanoutOutbox";

export class DmError extends Error {
  readonly code: DmRpcError;

  constructor(code: DmRpcError) {
    super(code);
    this.name = "DmError";
    this.code = code;
  }
}

export interface DmMember {
  readonly userId: UserId;
  readonly status: DmMemberStatus;
  readonly lastReadSeq: number;
  readonly readAt: string | null;
  readonly clearedThroughSeq: number;
  /** 已读回执开关（SOCIAL_DB social_settings 的会话内镜像，ADR-0252 §5）。 */
  readonly readReceipts: boolean;
  /** 本成员屏蔽了对方（SOCIAL_DB user_blocks 的会话内镜像，SIGLA-2141）；非空 = 会话不可写。 */
  readonly blockedAt: string | null;
  /** 本成员已注销（USER_DB users.deactivated_at 的会话内镜像，SIGLA-2141）；非空 = 会话只读。 */
  readonly deactivatedAt: string | null;
  /** 运营撤销私信权限（SOCIAL_DB social_settings.social_suspended_at 的会话内镜像，SIGLA-2147）；非空且未到期 = 不可写。 */
  readonly suspendedAt: string | null;
  /** 撤权到期时刻的镜像（SIGLA-2345）；NULL = 无期限。 */
  readonly suspendedUntil: string | null;
}

interface MemberRow extends SqlRow {
  readonly user_id: string;
  readonly status: string;
  readonly last_read_seq: number;
  readonly read_at: string | null;
  readonly cleared_through_seq: number;
  readonly read_receipts: number;
  readonly blocked_at: string | null;
  readonly deactivated_at: string | null;
  readonly suspended_at: string | null;
  readonly suspended_until: string | null;
}

interface MetaRow extends SqlRow {
  readonly kind: string;
  readonly dm_user_lo: string | null;
  readonly dm_user_hi: string | null;
  /** 请求的垃圾判据（reported / link / new_account）；null = 不是垃圾。 */
  readonly request_spam: string | null;
}

function toMember(row: MemberRow): DmMember {
  return {
    userId: row.user_id,
    status: row.status as DmMemberStatus,
    lastReadSeq: row.last_read_seq,
    readAt: row.read_at,
    clearedThroughSeq: row.cleared_through_seq,
    readReceipts: row.read_receipts === 1,
    blockedAt: row.blocked_at,
    deactivatedAt: row.deactivated_at,
    suspendedAt: row.suspended_at,
    suspendedUntil: row.suspended_until,
  };
}

function readMeta(storage: ChannelStorage): MetaRow | null {
  const [row] = storage.sql
    .exec<MetaRow>(
      "SELECT kind, dm_user_lo, dm_user_hi, request_spam FROM channel_meta WHERE id = 1",
    )
    .toArray();
  return row ?? null;
}

export function directMemberOf(storage: ChannelStorage, userId: UserId): DmMember | null {
  const [row] = storage.sql
    .exec<MemberRow>(
      "SELECT user_id, status, last_read_seq, read_at, cleared_through_seq, read_receipts, blocked_at, deactivated_at, suspended_at, suspended_until FROM members WHERE user_id = ?",
      userId,
    )
    .toArray();
  return row ? toMember(row) : null;
}

function requireMember(storage: ChannelStorage, userId: UserId): DmMember {
  const member = directMemberOf(storage, userId);
  if (member === null) throw new DmError("NOT_MEMBER");
  return member;
}

/** 会话里的两名成员（私信 entity 的提及对象只能落在这里）。 */
function memberIdsOf(storage: ChannelStorage): string[] {
  return storage.sql
    .exec<{ user_id: string }>("SELECT user_id FROM members")
    .toArray()
    .map((row) => row.user_id);
}

/** 写入拒绝码：任一方屏蔽 → BLOCKED；任一方注销 → PEER_DEACTIVATED；可写 → null。撤回是清除，不受限（SIGLA-2141）。 */
export function directConversationWriteError(storage: ChannelStorage): DmRpcError | null {
  const rows = storage.sql
    .exec<{ blocked_at: string | null; deactivated_at: string | null }>(
      "SELECT blocked_at, deactivated_at FROM members",
    )
    .toArray();
  if (rows.some((row) => row.blocked_at !== null)) return "BLOCKED";
  if (rows.some((row) => row.deactivated_at !== null)) return "PEER_DEACTIVATED";
  return null;
}

/** 此刻是否被撤权（镜像 + 到期惰性比较，SIGLA-2345）。 */
export function directMemberSuspended(member: DmMember, nowMs: number = Date.now()): boolean {
  return socialSuspensionActive(member.suspendedAt, member.suspendedUntil, nowMs);
}

/** 该成员此刻是否被运营撤销私信权限（SOCIAL_DB 的会话内镜像，SIGLA-2147；到期自动失效，SIGLA-2345）。 */
export function memberSuspended(
  storage: ChannelStorage,
  userId: UserId,
  nowMs: number = Date.now(),
): boolean {
  const member = directMemberOf(storage, userId);
  return member !== null && directMemberSuspended(member, nowMs);
}

/**
 * 运营撤权 / 恢复的会话内镜像（SIGLA-2147）。返回「此刻是否从可写变成撤权」（断线判据）；推送由 Worker 在写 D1 后调用。
 * 撤权时总是覆盖到期时刻：上一次撤权已到期、这次重新撤权，镜像要换成新的期限（SIGLA-2345）。
 */
export function setMemberSuspended(
  storage: ChannelStorage,
  input: {
    readonly userId: UserId;
    readonly suspended: boolean;
    readonly until?: string | null;
    readonly now: string;
  },
): boolean {
  const member = directMemberOf(storage, input.userId);
  if (member === null) return false;
  const nowMs = Date.parse(input.now);
  const wasSuspended = directMemberSuspended(member, nowMs);
  if (!input.suspended) {
    if (member.suspendedAt === null) return false;
    storage.sql.exec(
      "UPDATE members SET suspended_at = NULL, suspended_until = NULL WHERE user_id = ?",
      input.userId,
    );
    return wasSuspended;
  }
  storage.sql.exec(
    "UPDATE members SET suspended_at = ?, suspended_until = ? WHERE user_id = ?",
    wasSuspended && member.suspendedAt !== null ? member.suspendedAt : input.now,
    input.until ?? null,
    input.userId,
  );
  return !wasSuspended;
}

/** 屏蔽联动：只记本成员方向；解除只清本行，不补送屏蔽期间被拒的消息（SIGLA-2141）。返回是否真的变了。 */
export function setMemberBlocked(
  storage: ChannelStorage,
  input: { readonly userId: UserId; readonly blocked: boolean; readonly now: string },
): boolean {
  const member = directMemberOf(storage, input.userId);
  if (member === null) return false;
  if (input.blocked === (member.blockedAt !== null)) return false;
  storage.sql.exec(
    "UPDATE members SET blocked_at = ? WHERE user_id = ?",
    input.blocked ? input.now : null,
    input.userId,
  );
  return true;
}

function hasSpoken(storage: ChannelStorage, userId: UserId): boolean {
  return (
    storage.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE sender_id = ?", userId)
      .one().n > 0
  );
}

/**
 * 幂等 get-or-create（ADR-0252 §2 / §11），返回发起者的发送模式；null = 不能进入（不说明原因）。
 *
 * - 未初始化：按本次判定建元数据与两名成员——发起者 accepted，收件人 direct = accepted、request = request；denied 不建。
 * - 已初始化：资格只在首次发言判定，收紧不影响已接受的会话——对方已 accepted 即 direct（硬拒绝 = 屏蔽 / 未命名 /
 *   封禁照旧生效）。对方还在 request（我是发起请求的一方）时：我还没发言 → 按本次判定（denied 不能进；direct 说明
 *   对方此后关注了我，直接升为 accepted）；已发过那一条 → 仍是 request（只能看，发不了第二条）。
 *
 * 只建不投递：双方都没发言前不进任何人的列表。
 */
export function openDirectConversationMember(
  storage: ChannelStorage,
  input: {
    readonly pair: DirectPair;
    readonly initiatorId: UserId;
    /** 按收件人现行策略与关注关系的判定。 */
    readonly decision: DmEntryMode;
    /** 与策略无关的硬拒绝（任一方屏蔽、任一方未命名 / 注销、发起者被封禁）：已有会话也进不去。 */
    readonly hardDenied: boolean;
    /** 两人的已读回执开关（SOCIAL_DB 设置快照；握手 / 改设置时会再同步）。 */
    readonly readReceipts: { readonly initiator: boolean; readonly recipient: boolean };
    /**
     * 请求的垃圾判据（SIGLA-2138）：服务端在 open 时读齐的跨用户事实（被多人举报 / 新账户）。
     * 带链接那条由会话 DO 从请求正文自己补；不是请求（direct）时忽略。
     */
    readonly requestSpam?: DmRequestSpamSignal | null;
    /**
     * 收件人已注销（SIGLA-2141）：已有会话照常进入但只读；发送 / 编辑 / 表情被 `PEER_DEACTIVATED` 拒绝。
     * 注销不可逆，只写不清。
     */
    readonly peerDeactivated?: boolean;
    readonly now: string;
  },
): DmSendMode | null {
  const recipientId = directPeerOf(input.pair, input.initiatorId);
  return storage.transactionSync(() => {
    const meta = readMeta(storage);
    if (meta === null) {
      if (input.hardDenied || input.decision === "denied") return null;
      storage.sql.exec(
        "INSERT INTO channel_meta (id, kind, dm_user_lo, dm_user_hi, created_at, request_spam) VALUES (1, 'dm', ?, ?, ?, ?)",
        input.pair.lo,
        input.pair.hi,
        input.now,
        input.decision === "request" ? (input.requestSpam ?? null) : null,
      );
      storage.sql.exec(
        "INSERT INTO members (user_id, status, accepted_at, joined_at, read_receipts) VALUES (?, 'accepted', ?, ?, ?)",
        input.initiatorId,
        input.now,
        input.now,
        input.readReceipts.initiator ? 1 : 0,
      );
      const accepted = input.decision === "direct";
      storage.sql.exec(
        "INSERT INTO members (user_id, status, accepted_at, joined_at, read_receipts) VALUES (?, ?, ?, ?, ?)",
        recipientId,
        accepted ? "accepted" : "request",
        accepted ? input.now : null,
        input.now,
        input.readReceipts.recipient ? 1 : 0,
      );
      return input.decision;
    }
    if (meta.dm_user_lo !== input.pair.lo || meta.dm_user_hi !== input.pair.hi)
      throw new Error("direct conversation id collides with another pair");
    // 注销只读：已有会话照常进入，write path 按成员列拒绝（SIGLA-2141）。
    if (input.peerDeactivated)
      storage.sql.exec(
        "UPDATE members SET deactivated_at = COALESCE(deactivated_at, ?) WHERE user_id = ?",
        input.now,
        recipientId,
      );
    if (input.hardDenied) return null;
    const peer = requireMember(storage, recipientId);
    if (peer.status === "accepted") return "direct";
    if (hasSpoken(storage, input.initiatorId)) return "request";
    if (input.decision === "denied") return null;
    if (input.decision === "direct")
      storage.sql.exec(
        "UPDATE members SET status = 'accepted', accepted_at = ? WHERE user_id = ?",
        input.now,
        recipientId,
      );
    return input.decision;
  });
}

/** 某成员视角的双方状态（握手 / 状态变化时推给客户端）。不是私信 / 不是成员 → null。 */
export function directMembersViewOf(
  storage: ChannelStorage,
  viewerId: UserId,
): { readonly self: DmMemberStatus; readonly peer: DmMemberStatus } | null {
  const meta = readMeta(storage);
  if (meta === null || meta.dm_user_lo === null || meta.dm_user_hi === null) return null;
  const self = directMemberOf(storage, viewerId);
  if (self === null) return null;
  const peer = directMemberOf(
    storage,
    directPeerOf({ lo: meta.dm_user_lo, hi: meta.dm_user_hi }, viewerId),
  );
  return peer === null ? null : { self: self.status, peer: peer.status };
}

/** 只读：会话已初始化且对方对 viewer 是 accepted（availability 判断「已接受的旧会话」）。 */
export function isDirectPeerAccepted(storage: ChannelStorage, viewerId: UserId): boolean {
  return directMembersViewOf(storage, viewerId)?.peer === "accepted";
}

/** 收件人接受消息请求（ADR-0252 §3）：本成员转 accepted，会话进他的 primary 分区；发起者从此不受一条限制。 */
export function acceptDirectRequest(
  storage: ChannelStorage,
  input: { readonly userId: UserId; readonly now: string; readonly nowMs: number },
): void {
  storage.transactionSync(() => {
    const member = requireMember(storage, input.userId);
    if (member.status !== "request") throw new DmError("NOT_REQUEST");
    storage.sql.exec("UPDATE channel_head SET version = version + 1 WHERE id = 1");
    storage.sql.exec(
      "UPDATE members SET status = 'accepted', accepted_at = ? WHERE user_id = ?",
      input.now,
      input.userId,
    );
    enqueueInboxUpdates(storage, null, input.nowMs);
  });
}

/**
 * 收件人删除消息请求：把清空游标推到当前最后一条——会话从他的列表里消失（没有可见消息），未读归零。
 * 状态仍是 request：发起者那边不变（不泄露被删），一条限制照旧；收件人以后回复即接受。只给本人写 outbox。
 */
export function deleteDirectRequest(
  storage: ChannelStorage,
  input: { readonly userId: UserId; readonly now: string; readonly nowMs: number },
): void {
  storage.transactionSync(() => {
    const member = requireMember(storage, input.userId);
    if (member.status !== "request") throw new DmError("NOT_REQUEST");
    const { lastSeq } = readChannelHead(storage);
    storage.sql.exec("UPDATE channel_head SET version = version + 1 WHERE id = 1");
    storage.sql.exec(
      "UPDATE members SET cleared_through_seq = MAX(cleared_through_seq, ?) WHERE user_id = ?",
      lastSeq,
      input.userId,
    );
    enqueueInboxUpdates(storage, [input.userId], input.nowMs);
  });
}

/**
 * 清空记录（ADR-0252 §6，SIGLA-2140）：只把本人的清空游标推到当前最后一条，对方不受影响。
 * 此后本人的会话 / 收件箱只看见新消息；新消息到达时会话重新出现在列表里。没有可清的消息 → false，不写任何东西。
 */
export function clearDirectHistory(
  storage: ChannelStorage,
  input: { readonly userId: UserId; readonly nowMs: number },
): boolean {
  return storage.transactionSync(() => {
    const member = requireMember(storage, input.userId);
    const { lastSeq } = readChannelHead(storage);
    if (lastSeq <= member.clearedThroughSeq) return false;
    storage.sql.exec("UPDATE channel_head SET version = version + 1 WHERE id = 1");
    storage.sql.exec(
      "UPDATE members SET cleared_through_seq = MAX(cleared_through_seq, ?) WHERE user_id = ?",
      lastSeq,
      input.userId,
    );
    enqueueInboxUpdates(storage, [input.userId], input.nowMs);
    return true;
  });
}

/** 正文规则：去首尾空白后 1–4000 字。 */
export function normalizeDmBody(body: unknown): string {
  const normalized = normalizeDmBodyOrNull(body);
  if (normalized === null) throw new DmError("INVALID_BODY");
  return normalized;
}

/** 正文规则的可空版本：纯图片消息允许空正文（SIGLA-2144）。 */
export function normalizeDmBodyOrNull(body: unknown): string | null {
  if (typeof body !== "string") return null;
  const trimmed = body.trim();
  if (trimmed.length === 0 || trimmed.length > MESSAGE_BODY_MAX_LENGTH) return null;
  return trimmed;
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

// ── 图片上传票据（SIGLA-2144）──

/** `POST /dm/:conversationId/media` 成功后返回给客户端的票据；对象 key 不出 Worker。 */
export interface DmMediaUpload {
  readonly token: string;
  readonly objectKey: string;
  readonly expiresAt: number;
}

interface MediaUploadRow extends SqlRow {
  readonly token: string;
  readonly user_id: string;
  readonly object_key: string;
  readonly mime: string;
  readonly size: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly expires_at: number;
  readonly completed_at: string | null;
  readonly message_seq: number | null;
}

function requireWritableMember(storage: ChannelStorage, userId: UserId): DmMember {
  const member = requireMember(storage, userId);
  if (directMemberSuspended(member)) throw new DmError("DM_SUSPENDED");
  const writeError = directConversationWriteError(storage);
  if (writeError !== null) throw new DmError(writeError);
  return member;
}

/**
 * 建一张上传票据（不上传字节）：Worker 校验成员后调用，拿到 key 再写私有 R2，写完调 `completeDmMediaUpload`。
 * 票据 10 分钟有效；过期未挂到消息上的行与对象由下一次上传 / 发送顺带清理。
 */
export function createDmMediaUpload(
  storage: ChannelStorage,
  input: {
    readonly conversationId: string;
    readonly userId: UserId;
    readonly mime: DmImageMime;
    readonly size: number;
    readonly width: unknown;
    readonly height: unknown;
    readonly now: string;
    readonly nowMs: number;
  },
): DmMediaUpload {
  return storage.transactionSync(() => {
    requireWritableMember(storage, input.userId);
    storage.sql.exec(
      "DELETE FROM dm_media_uploads WHERE expires_at <= ? AND message_seq IS NULL",
      input.nowMs,
    );
    const token = crypto.randomUUID();
    const expiresAt = input.nowMs + DM_MEDIA_UPLOAD_TTL_MS;
    const objectKey = `dm/${input.conversationId}/${token}`;
    storage.sql.exec(
      `INSERT INTO dm_media_uploads (token, user_id, object_key, mime, size, width, height, created_at, expires_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      token,
      input.userId,
      objectKey,
      input.mime,
      input.size,
      normalizeDmImageDimension(input.width),
      normalizeDmImageDimension(input.height),
      input.now,
      expiresAt,
    );
    return { token, objectKey, expiresAt };
  });
}

/** 字节已写进 R2：把票据标完成。票据不属于该成员 / 已过期 → false（调用方删掉刚写的对象）。 */
export function completeDmMediaUpload(
  storage: ChannelStorage,
  input: {
    readonly userId: UserId;
    readonly token: string;
    readonly size: number;
    readonly now: string;
    readonly nowMs: number;
  },
): boolean {
  return storage.transactionSync(() => {
    const row = mediaUploadOf(storage, input.userId, input.token);
    if (row === null || row.completed_at !== null || row.expires_at <= input.nowMs) return false;
    storage.sql.exec(
      "UPDATE dm_media_uploads SET completed_at = ?, size = ? WHERE token = ?",
      input.now,
      input.size,
      input.token,
    );
    return true;
  });
}

/** 写 R2 失败 / 上传中断：删掉票据（对象若已写由调用方删）。 */
export function discardDmMediaUpload(
  storage: ChannelStorage,
  input: { readonly userId: UserId; readonly token: string },
): void {
  storage.transactionSync(() => {
    storage.sql.exec(
      "DELETE FROM dm_media_uploads WHERE token = ? AND user_id = ? AND message_seq IS NULL",
      input.token,
      input.userId,
    );
  });
}

function mediaUploadOf(
  storage: ChannelStorage,
  userId: UserId,
  token: string,
): MediaUploadRow | null {
  const [row] = storage.sql
    .exec<MediaUploadRow>(
      "SELECT token, user_id, object_key, mime, size, width, height, expires_at, completed_at, message_seq FROM dm_media_uploads WHERE token = ? AND user_id = ?",
      token,
      userId,
    )
    .toArray();
  return row ?? null;
}

/** 举报快照（SIGLA-2147）：成员 + 消息未撤回 → 视图与私有对象坐标；否则 null。 */
export function messageSnapshotForReport(
  storage: ChannelStorage,
  userId: UserId,
  messageId: string,
): {
  readonly message: ChannelMessageView;
  readonly attachments: readonly {
    readonly position: number;
    readonly objectKey: string;
    readonly mime: string;
    readonly size: number;
    readonly width: number | null;
    readonly height: number | null;
  }[];
} | null {
  if (directMemberOf(storage, userId) === null) return null;
  const message = findChannelMessageById(storage, messageId);
  if (message === null || message.deletedAt !== null) return null;
  const attachments = storage.sql
    .exec<{
      position: number;
      object_key: string;
      mime: string;
      size: number;
      width: number | null;
      height: number | null;
    }>(
      "SELECT position, object_key, mime, size, width, height FROM message_attachments WHERE seq = ? ORDER BY position",
      message.seq,
    )
    .toArray()
    .map((row) => ({
      position: row.position,
      objectKey: row.object_key,
      mime: row.mime,
      size: row.size,
      width: row.width,
      height: row.height,
    }));
  return { message, attachments };
}

/** 运营审核上下文（SIGLA-2147）：被举报消息前后各 `radius` 条，含墓碑；消息不存在 → null。 */
export function messageContextForOps(
  storage: ChannelStorage,
  messageId: string,
  radius: number,
): ChannelMessageView[] | null {
  const target = findChannelMessageById(storage, messageId);
  if (target === null) return null;
  const span = Math.max(0, Math.min(radius, 20));
  return channelMessagesBetweenSeqs(storage, Math.max(1, target.seq - span), target.seq + span);
}

/** 运营对私信消息的处置（SIGLA-2344，ADR-0283 §5）：删除 / 标待审 / 恢复（含申诉成立后恢复删除）。 */
export type DmOpsMessageAction = "message_remove" | "message_hold" | "message_release";

const DM_OPS_MODERATION: Record<DmOpsMessageAction, "visible" | "held" | "removed"> = {
  message_remove: "removed",
  message_hold: "held",
  message_release: "visible",
};

/**
 * 运营处置一条私信消息：只改审核状态，正文 / 附件留在会话里（申诉成立恢复就是改回 visible）。
 * 消息不存在或已被作者撤回 → null（没有可处置内容）；状态有变就给双方收件箱写投影（列表摘要随之折叠）。
 */
export function moderateDirectMessageForOps(
  storage: ChannelStorage,
  input: {
    readonly messageId: string;
    readonly action: DmOpsMessageAction;
    readonly nowMs: number;
  },
): { readonly message: ChannelMessageView; readonly changed: boolean } | null {
  const target = findChannelMessageById(storage, input.messageId);
  if (target === null) return null;
  return storage.transactionSync(() => {
    const result = setChannelMessageModerationInTransaction(storage, {
      seq: target.seq,
      moderation: DM_OPS_MODERATION[input.action],
    });
    if (result?.changed === true) enqueueInboxUpdates(storage, null, input.nowMs);
    return result;
  });
}

/**
 * 清空记录后的图片回收（SIGLA-2147）：只有**双方**都清到某条之后，这些消息的图片才没有任何读者，
 * 可以删附件行并从 R2 删对象。返回被释放的对象 key；对方还没清到的部分保留。
 */
export function releaseAttachmentsBothCleared(storage: ChannelStorage): string[] {
  const members = storage.sql
    .exec<{ cleared_through_seq: number }>("SELECT cleared_through_seq FROM members")
    .toArray();
  if (members.length < 2) return [];
  const through = Math.min(...members.map((member) => member.cleared_through_seq));
  if (through <= 0) return [];
  const keys = storage.sql
    .exec<{ object_key: string }>(
      "SELECT object_key FROM message_attachments WHERE seq <= ? ORDER BY seq, position",
      through,
    )
    .toArray()
    .map((row) => row.object_key);
  if (keys.length > 0) storage.sql.exec("DELETE FROM message_attachments WHERE seq <= ?", through);
  return keys;
}

/** 该会话里仍在使用的私有对象（附件 + 未过期的上传票据）；孤儿清扫按它做差集。 */
export function liveMediaObjectKeys(storage: ChannelStorage, nowMs: number): string[] {
  storage.sql.exec(
    "DELETE FROM dm_media_uploads WHERE expires_at <= ? AND message_seq IS NULL",
    nowMs,
  );
  return storage.sql
    .exec<{ object_key: string }>(
      `SELECT object_key FROM message_attachments
UNION SELECT object_key FROM dm_media_uploads WHERE message_seq IS NULL AND expires_at > ?`,
      nowMs,
    )
    .toArray()
    .map((row) => row.object_key);
}

const MEDIA_SWEEP_INTERVAL_MS = 60 * 60_000;

/** 是否到了下一次孤儿图片清扫时刻（每小时一次）。 */
export function mediaSweepDue(storage: ChannelStorage, nowMs: number): boolean {
  const [row] = storage.sql
    .exec<{ last_swept_at: string | null }>(
      "SELECT last_swept_at FROM media_sweep_meta WHERE id = 1",
    )
    .toArray();
  if (row === undefined || row.last_swept_at === null) return true;
  return nowMs - Date.parse(row.last_swept_at) >= MEDIA_SWEEP_INTERVAL_MS;
}

export function markMediaSwept(storage: ChannelStorage, now: string): void {
  storage.sql.exec("UPDATE media_sweep_meta SET last_swept_at = ? WHERE id = 1", now);
}

/** 下一次孤儿图片清扫时刻（alarm 排期用）；从未扫过 → 现在。 */
export function nextMediaSweepAt(storage: ChannelStorage, nowMs: number): number {
  const [row] = storage.sql
    .exec<{ last_swept_at: string | null }>(
      "SELECT last_swept_at FROM media_sweep_meta WHERE id = 1",
    )
    .toArray();
  if (row === undefined || row.last_swept_at === null) return nowMs;
  return Date.parse(row.last_swept_at) + MEDIA_SWEEP_INTERVAL_MS;
}

/**
 * 发送时把票据换成附件行（同一事务）：票据必须是本人的、已完成的、未过期的、还没被别的消息用掉。
 * 一条消息最多 4 张；重复 token 视为坏请求。
 */
function attachUploadsToMessage(
  storage: ChannelStorage,
  seq: number,
  senderId: UserId,
  attachments: readonly { readonly token: string }[] | undefined,
  nowMs: number,
): void {
  if (attachments === undefined || attachments.length === 0) return;
  if (attachments.length > DM_MAX_IMAGES) throw new DmError("INVALID_ATTACHMENT");
  const seen = new Set<string>();
  const rows: MediaUploadRow[] = [];
  for (const attachment of attachments) {
    if (typeof attachment.token !== "string" || seen.has(attachment.token))
      throw new DmError("INVALID_ATTACHMENT");
    seen.add(attachment.token);
    const row = mediaUploadOf(storage, senderId, attachment.token);
    if (
      row === null ||
      row.completed_at === null ||
      row.message_seq !== null ||
      row.expires_at <= nowMs
    )
      throw new DmError("INVALID_ATTACHMENT");
    rows.push(row);
  }
  rows.forEach((row, position) => {
    insertChannelMessageAttachmentInTransaction(storage, {
      seq,
      position,
      kind: "image",
      objectKey: row.object_key,
      mime: row.mime,
      size: row.size,
      width: row.width,
      height: row.height,
    });
    storage.sql.exec("UPDATE dm_media_uploads SET message_seq = ? WHERE token = ?", seq, row.token);
  });
}

/** 会话里还有别的成员处于 request：这名发送者是待接受请求的发起者。 */
function awaitsAcceptance(storage: ChannelStorage, senderId: UserId): boolean {
  return (
    storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM members WHERE status = 'request' AND user_id <> ?",
        senderId,
      )
      .one().n > 0
  );
}

/**
 * 发送一条纯文本（ADR-0252 §3 / §12 / §13）。同一 `transactionSync`：追加消息、发送者已读推到这条（自己发的不算未读）、
 * 回复视为接受（收件人在请求里发言即转 accepted）、给两名成员各写一行 outbox。请求未被接受时发起者至多一条（REQUEST_PENDING）。`messageId` 已存在且是同一发送者 → 原样返回（`duplicate`），不再投递。
 * `replyToSeq`（SIGLA-2139）指向一条已存在、未撤回的消息，否则 `MESSAGE_NOT_FOUND`。
 */
export function sendDirectMessage(
  storage: ChannelStorage,
  input: {
    readonly senderId: UserId;
    readonly messageId: string;
    readonly body: unknown;
    readonly replyToSeq?: number | null;
    /** 已上传的图片票据（SIGLA-2144）；正文可为空。 */
    readonly attachments?: readonly { readonly token: string }[];
    /** 分享卡片（SIGLA-2145）：与正文二选一。 */
    /** 客户端发来的卡片（契约形状，草稿策略也能到这里，由 `parseDmCard` 判拒绝码）。 */
    readonly card?: DmWireCard;
    /** 输入框产出的 mention / cashtag（SIG-249）；外链由服务端识别后补齐。 */
    readonly entities?: unknown;
    readonly now: string;
    readonly nowMs: number;
  },
): {
  readonly message: ChannelMessageView;
  readonly duplicate: boolean;
  /** 这条是收件人在请求里的回复（回复即接受）：成员状态随之变了。 */
  readonly accepted: boolean;
} {
  if (!ULID.test(input.messageId)) throw new DmError("BAD_REQUEST");
  const card = input.card === undefined ? null : parseCardOrThrow(input.card);
  const body = normalizeDmBodyOrNull(input.body);
  if (card !== null && (body !== null || (input.attachments?.length ?? 0) > 0))
    throw new DmError("BAD_REQUEST");
  if (
    body === null &&
    card === null &&
    (input.attachments === undefined || input.attachments.length === 0)
  )
    throw new DmError("INVALID_BODY");
  // entity 只能落在文本正文上；卡片 / 纯图片消息带 entity 一律拒。
  if (body === null && input.entities !== undefined && input.entities !== null)
    throw new DmError("BAD_REQUEST");
  // 密钥强证据（SIGLA-2146）：正文里出现校验和通过的助记词或 0x + 64 hex，整条拒收。
  if (body !== null && dmSecretBlockMessage(body)) throw new DmError("SECRET_IN_MESSAGE");
  return storage.transactionSync(() => {
    const sender = requireMember(storage, input.senderId);
    if (directMemberSuspended(sender, input.nowMs)) throw new DmError("DM_SUSPENDED");
    const writeError = directConversationWriteError(storage);
    if (writeError !== null) throw new DmError(writeError);
    const existing = findChannelMessageById(storage, input.messageId);
    if (existing !== null) {
      if (existing.senderId !== input.senderId) throw new DmError("MESSAGE_ID_CONFLICT");
      return { message: existing, duplicate: true, accepted: false };
    }
    // 消息请求未被接受：发起者只有一条纯文本（卡片 / 图片都不是纯文本）。
    if (
      awaitsAcceptance(storage, input.senderId) &&
      (card !== null ||
        hasSpoken(storage, input.senderId) ||
        (input.attachments !== undefined && input.attachments.length > 0))
    )
      throw new DmError("REQUEST_PENDING");
    const replyToSeq = replyTargetOf(storage, input.replyToSeq);
    const checked =
      body === null ? null : normalizeDmEntities(body, input.entities, memberIdsOf(storage));
    if (checked !== null && !checked.ok) throw new DmError(checked.error);
    const inserted = appendChannelMessageInTransaction(storage, {
      messageId: input.messageId,
      senderId: input.senderId,
      kind: card === null ? "text" : "card",
      // 纯图片消息用哨兵正文占位（schema 要求 text 正文非空）；读模型会把它折成 null。
      body: card === null ? (body ?? DM_IMAGE_ONLY_BODY) : null,
      cardKind: card?.kind ?? null,
      cardRef: card?.ref ?? null,
      cardPayloadJson: card === null ? null : JSON.stringify(card.payload),
      replyToSeq,
      createdAt: input.now,
      ...(body === null
        ? {}
        : { entities: dmEntitiesForBody(body, checked === null ? [] : checked.entities) }),
    });
    attachUploadsToMessage(storage, inserted.seq, input.senderId, input.attachments, input.nowMs);
    const message = findChannelMessageBySeq(storage, inserted.seq) ?? inserted;
    storage.sql.exec(
      `UPDATE members SET last_read_seq = ?, read_at = ?, status = 'accepted', accepted_at = COALESCE(accepted_at, ?)
WHERE user_id = ?`,
      message.seq,
      input.now,
      input.now,
      sender.userId,
    );
    enqueueInboxUpdates(storage, null, input.nowMs);
    return { message, duplicate: false, accepted: sender.status === "request" };
  });
}

/**
 * 引用回复的目标（SIGLA-2139）：未给 → null；不存在 / 已撤回 → MESSAGE_NOT_FOUND（客户端据此提示重试）。
 */
function replyTargetOf(
  storage: ChannelStorage,
  replyToSeq: number | null | undefined,
): number | null {
  if (replyToSeq === undefined || replyToSeq === null) return null;
  if (!Number.isSafeInteger(replyToSeq) || replyToSeq < 1) throw new DmError("BAD_REQUEST");
  const target = findChannelMessageBySeq(storage, replyToSeq);
  // 运营删除的消息不能再被引用（SIGLA-2344）。
  if (target === null || target.deletedAt !== null || target.moderation === "removed")
    throw new DmError("MESSAGE_NOT_FOUND");
  return replyToSeq;
}

/**
 * 阅读推进（只前进）：写本成员的 `last_read_seq`，bump 会话版本（收件箱按 version 幂等，否则这次已读会被当成重复），
 * 只给本人的收件箱写 outbox（对方是否可见已读归已读回执票）。没前进 → false，不写任何东西。
 */
export function markDirectRead(
  storage: ChannelStorage,
  input: {
    readonly userId: UserId;
    readonly seq: number;
    readonly now: string;
    readonly nowMs: number;
  },
): boolean {
  if (!Number.isSafeInteger(input.seq) || input.seq < 0) throw new DmError("BAD_REQUEST");
  return storage.transactionSync(() => {
    const member = requireMember(storage, input.userId);
    const target = Math.min(input.seq, readChannelHead(storage).lastSeq);
    if (target <= member.lastReadSeq) return false;
    storage.sql.exec("UPDATE channel_head SET version = version + 1 WHERE id = 1");
    storage.sql.exec(
      "UPDATE members SET last_read_seq = ?, read_at = ? WHERE user_id = ?",
      target,
      input.now,
      input.userId,
    );
    enqueueInboxUpdates(storage, [input.userId], input.nowMs);
    return true;
  });
}

/** 某成员看到的「对方读到哪」（已读回执对等过滤后的结果）。 */
export interface DmPeerReadState {
  readonly peerId: UserId;
  readonly seq: number;
  readonly at: string | null;
  readonly visible: boolean;
}

/**
 * 同步某成员在会话内的已读回执开关（SOCIAL_DB 设置的镜像，ADR-0252 §5）。返回是否真的变了。
 * 只影响可见性，不动 `last_read_seq`——「我读到哪」恒记，自己的角标 / 未读照常清。
 */
export function setMemberReadReceipts(
  storage: ChannelStorage,
  userId: UserId,
  enabled: boolean,
): boolean {
  const member = directMemberOf(storage, userId);
  if (member === null || member.readReceipts === enabled) return false;
  storage.sql.exec(
    "UPDATE members SET read_receipts = ? WHERE user_id = ?",
    enabled ? 1 : 0,
    userId,
  );
  return true;
}

/**
 * 对方读到哪、是否可见（对等 + 请求态）：可见 = 双方都开着回执，且读者已接受会话（请求未接受时发送者看不到已读）。
 * 不是私信 / 不是成员 → null。
 */
export function peerReadStateOf(storage: ChannelStorage, viewerId: UserId): DmPeerReadState | null {
  const meta = readMeta(storage);
  if (meta === null || meta.dm_user_lo === null || meta.dm_user_hi === null) return null;
  const viewer = directMemberOf(storage, viewerId);
  if (viewer === null) return null;
  const peerId = directPeerOf({ lo: meta.dm_user_lo, hi: meta.dm_user_hi }, viewerId);
  const peer = directMemberOf(storage, peerId);
  if (peer === null) return null;
  return {
    peerId,
    seq: peer.lastReadSeq,
    at: peer.readAt,
    visible: viewer.readReceipts && peer.readReceipts && peer.status === "accepted",
  };
}

interface LastMessageRow extends SqlRow {
  readonly seq: number;
  readonly message_id: string;
  readonly sender_id: string;
  readonly kind: string;
  readonly body: string | null;
  readonly card_kind: string | null;
  readonly card_payload_json: string | null;
  readonly created_at: string;
  readonly deleted_at: string | null;
  readonly moderation: "visible" | "held" | "removed";
}

type DmWireCard = NonNullable<DmSendParams["card"]>;

function parseCardOrThrow(input: DmWireCard): DmCardInput {
  const result = parseDmCard(input.kind, input.ref, input.payload);
  if (!result.ok) throw new DmError(result.error);
  return result.card;
}

function previewOf(body: string | null): string | null {
  if (body === null || isDmImageOnlyBody(body)) return null;
  const line = body.replace(/\s+/g, " ").trim();
  return line.length > MESSAGE_PREVIEW_MAX_LENGTH
    ? line.slice(0, MESSAGE_PREVIEW_MAX_LENGTH - 1) + "…"
    : line;
}

/** 卡片行的列表摘要：从快照重新解析；坏载荷（旧副本 / 手写行）退成一句中性占位。 */
function cardPreviewOf(kind: string | null, payloadJson: string | null): string | null {
  if (kind === null) return null;
  if (payloadJson === null) return "Card";
  try {
    const parsed = parseDmCard(kind, "card", JSON.parse(payloadJson));
    return parsed.ok ? dmCardPreviewOf(parsed.card) : "Card";
  } catch {
    return "Card";
  }
}

function hasImageAttachment(storage: ChannelStorage, seq: number | undefined): boolean {
  if (seq === undefined) return false;
  return (
    storage.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM message_attachments WHERE seq = ?", seq)
      .one().n > 0
  );
}

/**
 * 待接受请求的垃圾判据（SIGLA-2138）：被多人举报最强（服务端 open 时写进元数据），其次请求正文带链接
 *（会话 DO 自己看得到，零 D1 读），最后是服务端给的「新账户」。已接受的会话不再判。
 */
function requestSignalOf(
  storage: ChannelStorage,
  meta: MetaRow,
  member: DmMember,
): DmRequestSpamSignal | null {
  if (member.status !== "request") return null;
  const base = meta.request_spam as DmRequestSpamSignal | null;
  if (base === "reported") return "reported";
  return requestMessageHasLink(storage, member.userId) ? "link" : base;
}

/** 请求里对方发来的那一条（接受前只允许一条）是否带外链。 */
function requestMessageHasLink(storage: ChannelStorage, memberId: UserId): boolean {
  return storage.sql
    .exec<{ body: string | null }>(
      "SELECT body FROM messages WHERE sender_id <> ? AND deleted_at IS NULL AND body IS NOT NULL ORDER BY seq",
      memberId,
    )
    .toArray()
    .some((row) => row.body !== null && containsExternalLink(row.body));
}

/** 某成员收件箱那一行的全量快照（清空游标之前的消息对他不存在）。 */
export function inboxUpdateFor(storage: ChannelStorage, userId: UserId): ConversationInboxUpdate {
  const meta = readMeta(storage);
  if (meta === null) throw new Error("channel is not initialized");
  const member = requireMember(storage, userId);
  const requestSignal = requestSignalOf(storage, meta, member);
  const head = readChannelHead(storage);
  const [last] = storage.sql
    .exec<LastMessageRow>(
      "SELECT seq, message_id, sender_id, kind, body, card_kind, card_payload_json, created_at, deleted_at, moderation FROM messages WHERE seq > ? ORDER BY seq DESC LIMIT 1",
      member.clearedThroughSeq,
    )
    .toArray();
  const unread = storage.sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM messages WHERE seq > ? AND sender_id <> ? AND deleted_at IS NULL",
      Math.max(member.lastReadSeq, member.clearedThroughSeq),
      userId,
    )
    .one().n;
  // 运营处置（SIGLA-2344）：删除对双方、待审对非作者都不露摘要。
  const lastHidden =
    last !== undefined &&
    (last.moderation === "removed" || (last.moderation === "held" && last.sender_id !== userId));
  const pair =
    meta.dm_user_lo !== null && meta.dm_user_hi !== null
      ? { lo: meta.dm_user_lo, hi: meta.dm_user_hi }
      : null;
  return {
    conversationId: "",
    kind: meta.kind as ChannelKind,
    peerId: pair ? directPeerOf(pair, userId) : null,
    version: head.version,
    lastSeq: head.lastSeq,
    lastMessageId: last?.message_id ?? null,
    lastSenderId: last?.sender_id ?? null,
    preview:
      last === undefined || last.deleted_at !== null || lastHidden
        ? null
        : last.kind === "card"
          ? cardPreviewOf(last.card_kind, last.card_payload_json)
          : previewOf(last.body),
    lastMessageAt: last?.created_at ?? null,
    // 运营删除按墓碑算（列表不露原文，SIGLA-2344）。
    lastMessageUnsent:
      last !== undefined && (last.deleted_at !== null || last.moderation === "removed"),
    lastMessageHasImage:
      last !== undefined &&
      last.deleted_at === null &&
      !lastHidden &&
      hasImageAttachment(storage, last.seq),
    readSeq: member.lastReadSeq,
    unreadCount: unread,
    folder: requestFolderOf(member.status, requestSignal !== null),
    requestSignal,
  };
}

/** 给成员（null = 全部成员）写 outbox：payload 是当前版本的全量快照，`conversationId` 由投递方补上（DO 名）。 */
export function enqueueInboxUpdates(
  storage: ChannelStorage,
  recipients: readonly UserId[] | null,
  nowMs: number,
): void {
  const targets =
    recipients ??
    storage.sql
      .exec<{ user_id: string }>("SELECT user_id FROM members ORDER BY user_id")
      .toArray()
      .map((row) => row.user_id);
  for (const userId of targets) {
    const update = inboxUpdateFor(storage, userId);
    enqueueDmFanout(storage, userId, update, nowMs);
  }
}
