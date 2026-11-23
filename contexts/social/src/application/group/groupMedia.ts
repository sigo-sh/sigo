// 群图片的用例（PRD §E，SIGLA-2294）：全部跑在群 DO 的 `ChannelStorage` 上。
//  * 上传票据：Worker 验完身份 / 魔数 / CSAM 后向群 DO 领票（现场判成员、频道发言权、归档），写 R2 后标完成；
//  * 发送：票据在落库的同一事务里换成附件行并删除（一次性）；
//  * 读：签名公开读不经群 DO；会话读由 `groupMediaObjectFor` 判读者与审核状态；
//  * 回收：删消息的附件与过期未用的票据都进 `media_delete_outbox`，alarm 删 R2 对象。
import {
  DM_MAX_IMAGES,
  DM_MEDIA_UPLOAD_TTL_MS,
  normalizeDmImageDimension,
  type DmImageMime,
} from "../../domain/dm/dmMedia";
import { canReadGroupChannel, groupPostDenialOf } from "../../domain/group/groupChannels";
import {
  groupMediaObjectKey,
  groupMediaSignable,
  type GroupMessageModeration,
} from "../../domain/group/groupMedia";
import type { ChannelAudience, ChannelPostPolicy } from "../../domain/social.types";
import type { GroupAttachmentView, GroupRpcError } from "../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";
import { groupMemberRole, groupReaderOf, readGroupProfileRow } from "./groupAuthority";
import { groupMemberSendStateOf } from "./groupSendState";

/** 删除 R2 对象失败后的退避（1 分钟起、翻倍、封顶 1 小时）。 */
const DELETE_RETRY_BASE_MS = 60_000;
const DELETE_RETRY_MAX_MS = 60 * 60_000;
/** 一次 alarm 至多删多少个对象（R2 delete 是网络调用，别让一次 alarm 拖太久）。 */
const DELETE_BATCH = 100;

export type GroupMediaUploadOutcome =
  | {
      readonly ok: true;
      readonly token: string;
      readonly objectKey: string;
      readonly expiresAt: number;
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

/**
 * 领一张上传票据（不传字节）：发言资格与发送同一套现场判定（`groupPostDenialOf`）。新成员档不能发图（R11）随信任档在
 * SIGLA-2302 接入。票据 10 分钟有效；过期未用的由 alarm 回收（`sweepExpiredGroupUploads`）。
 */
export function createGroupMediaUpload(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly channelId: string;
    readonly uploadId: string;
    readonly mime: DmImageMime;
    readonly size: number;
    readonly width: unknown;
    readonly height: unknown;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupMediaUploadOutcome {
  return storage.transactionSync((): GroupMediaUploadOutcome => {
    const profile = readGroupProfileRow(storage);
    const channel = channelOf(storage, input.channelId);
    if (profile === null || channel === null) return { ok: false, error: "CHANNEL_NOT_FOUND" };
    const member = groupMemberSendStateOf(storage, input.userId, input.nowMs);
    const denial = groupPostDenialOf({
      role: groupMemberRole(storage, input.userId),
      audience: channel.audience,
      postPolicy: channel.post_policy,
      archived: profile.archived_at !== null,
      timedOutUntilMs: member?.timedOutUntilMs ?? null,
      suspended: member?.suspended ?? false,
      termsAccepted: member?.termsAccepted ?? true,
      nowMs: input.nowMs,
    });
    if (denial !== null) return { ok: false, error: denial };
    // R11 媒体档（ADR-0282 §2）：新成员档不能发图片；在领票时就拒，别让字节白传一趟。
    if (member === null || member.trustTier === "new")
      return { ok: false, error: "MEDIA_NOT_ALLOWED" };
    const token = crypto.randomUUID();
    const expiresAt = input.nowMs + DM_MEDIA_UPLOAD_TTL_MS;
    const expiresAtIso = new Date(expiresAt).toISOString();
    const objectKey = groupMediaObjectKey(profile.group_id, input.channelId, input.uploadId);
    storage.sql.exec(
      `INSERT INTO group_media_uploads (token, user_id, channel_id, object_key, mime, size, width, height, created_at, expires_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      token,
      input.userId,
      input.channelId,
      objectKey,
      input.mime,
      input.size,
      normalizeDmImageDimension(input.width),
      normalizeDmImageDimension(input.height),
      input.now,
      expiresAtIso,
    );
    return { ok: true, token, objectKey, expiresAt };
  });
}

/** 字节已写进 R2：标完成。票据不属于该成员 / 已过期 / 已完成 → false（调用方删掉刚写的对象）。 */
export function completeGroupMediaUpload(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly token: string;
    readonly size: number;
    readonly now: string;
    readonly nowMs: number;
  },
): boolean {
  return storage.transactionSync(() => {
    const [row] = storage.sql
      .exec<{ completed_at: string | null; expires_at: string }>(
        "SELECT completed_at, expires_at FROM group_media_uploads WHERE token = ? AND user_id = ?",
        input.token,
        input.userId,
      )
      .toArray();
    if (row === undefined || row.completed_at !== null || row.expires_at <= input.now) return false;
    storage.sql.exec(
      "UPDATE group_media_uploads SET completed_at = ?, size = ? WHERE token = ?",
      input.now,
      input.size,
      input.token,
    );
    return true;
  });
}

/** 写 R2 失败：删掉票据（对象没写成，不进删除 outbox）。 */
export function discardGroupMediaUpload(
  storage: ChannelStorage,
  input: { readonly userId: string; readonly token: string },
): void {
  storage.sql.exec(
    "DELETE FROM group_media_uploads WHERE token = ? AND user_id = ?",
    input.token,
    input.userId,
  );
}

interface UploadRow extends SqlRow {
  readonly token: string;
  readonly object_key: string;
  readonly mime: string;
  readonly size: number;
  readonly width: number | null;
  readonly height: number | null;
}

/**
 * 解析发送参数里的票据（不写库）：本人的、本频道的、已完成的、未过期的；≤ 4 张、不重复。
 * 不合格 → `INVALID_ATTACHMENT`；没带 → 空数组。
 */
export function resolveGroupAttachmentTokens(
  storage: ChannelStorage,
  input: {
    readonly senderId: string;
    readonly channelId: string;
    readonly attachments: unknown;
    readonly now: string;
  },
): readonly UploadRow[] | "INVALID_ATTACHMENT" {
  if (input.attachments === undefined || input.attachments === null) return [];
  if (!Array.isArray(input.attachments) || input.attachments.length > DM_MAX_IMAGES)
    return "INVALID_ATTACHMENT";
  const seen = new Set<string>();
  const rows: UploadRow[] = [];
  for (const item of input.attachments as unknown[]) {
    const token = (item as { token?: unknown } | null)?.token;
    if (typeof token !== "string" || seen.has(token)) return "INVALID_ATTACHMENT";
    seen.add(token);
    const [row] = storage.sql
      .exec<UploadRow & { completed_at: string | null; expires_at: string }>(
        `SELECT token, object_key, mime, size, width, height, completed_at, expires_at FROM group_media_uploads
WHERE token = ? AND user_id = ? AND channel_id = ?`,
        token,
        input.senderId,
        input.channelId,
      )
      .toArray();
    if (row === undefined || row.completed_at === null || row.expires_at <= input.now)
      return "INVALID_ATTACHMENT";
    rows.push(row);
  }
  return rows;
}

/** 发送事务里把票据换成附件行并删除票据（一次性）。调用方已在同一事务里插好消息行。 */
export function attachGroupUploads(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
  uploads: readonly UploadRow[],
): void {
  uploads.forEach((upload, position) => {
    storage.sql.exec(
      `INSERT INTO group_message_attachments (channel_id, seq, position, object_key, mime, size, width, height)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      channelId,
      seq,
      position,
      upload.object_key,
      upload.mime,
      upload.size,
      upload.width,
      upload.height,
    );
    storage.sql.exec("DELETE FROM group_media_uploads WHERE token = ?", upload.token);
  });
}

interface AttachmentRow extends SqlRow {
  readonly channel_id: string;
  readonly seq: number;
  readonly position: number;
  readonly object_key: string;
  readonly mime: DmImageMime;
  readonly size: number;
  readonly width: number | null;
  readonly height: number | null;
}

/** 一个频道里一批消息的附件（按 seq → 位置升序），不带 URL（签名由群 DO 在出口补）。 */
export function groupAttachmentsOf(
  storage: ChannelStorage,
  channelId: string,
  seqs: readonly number[],
): Map<number, GroupAttachmentView[]> {
  const result = new Map<number, GroupAttachmentView[]>();
  if (seqs.length === 0) return result;
  const placeholders = seqs.map(() => "?").join(",");
  for (const row of storage.sql
    .exec<AttachmentRow>(
      `SELECT channel_id, seq, position, object_key, mime, size, width, height FROM group_message_attachments
WHERE channel_id = ? AND seq IN (${placeholders}) ORDER BY seq, position`,
      channelId,
      ...seqs,
    )
    .toArray()) {
    const list = result.get(row.seq) ?? [];
    list.push({
      position: row.position,
      mime: row.mime,
      size: row.size,
      width: row.width,
      height: row.height,
      url: null,
    });
    result.set(row.seq, list);
  }
  return result;
}

/** 删消息（作者删 / staff 删 / 抹除）：附件行删掉、对象进删除 outbox。调用方在同一事务里。 */
export function releaseGroupMessageAttachments(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
  now: string,
): void {
  const keys = storage.sql
    .exec<{ object_key: string }>(
      "SELECT object_key FROM group_message_attachments WHERE channel_id = ? AND seq = ?",
      channelId,
      seq,
    )
    .toArray()
    .map((row) => row.object_key);
  if (keys.length === 0) return;
  for (const key of keys) enqueueGroupObjectDelete(storage, key, now);
  storage.sql.exec(
    "DELETE FROM group_message_attachments WHERE channel_id = ? AND seq = ?",
    channelId,
    seq,
  );
}

/**
 * 一个群桶对象进删除 outbox（图片、归档段旧版本都走这里）：`at` 起可删，alarm 删 R2 成功删行、失败退避。
 * 调用方在同一事务里。
 */
export function enqueueGroupObjectDelete(
  storage: ChannelStorage,
  objectKey: string,
  at: string,
): void {
  storage.sql.exec(
    "INSERT INTO media_delete_outbox (object_key, next_attempt_at) VALUES (?, ?) ON CONFLICT (object_key) DO NOTHING",
    objectKey,
    at,
  );
}

/** 过期未用的票据：删票据行、对象（若已写）进删除 outbox。返回回收了几张。 */
export function sweepExpiredGroupUploads(storage: ChannelStorage, nowMs: number): number {
  const now = new Date(nowMs).toISOString();
  return storage.transactionSync(() => {
    const keys = storage.sql
      .exec<{ object_key: string }>(
        "SELECT object_key FROM group_media_uploads WHERE expires_at <= ?",
        now,
      )
      .toArray()
      .map((row) => row.object_key);
    for (const key of keys) enqueueGroupObjectDelete(storage, key, now);
    if (keys.length > 0)
      storage.sql.exec("DELETE FROM group_media_uploads WHERE expires_at <= ?", now);
    return keys.length;
  });
}

/** 到期该删的对象（至多一批）。 */
export function dueGroupMediaDeletes(storage: ChannelStorage, nowMs: number): string[] {
  return storage.sql
    .exec<{ object_key: string }>(
      "SELECT object_key FROM media_delete_outbox WHERE next_attempt_at <= ? ORDER BY next_attempt_at LIMIT ?",
      new Date(nowMs).toISOString(),
      DELETE_BATCH,
    )
    .toArray()
    .map((row) => row.object_key);
}

export function ackGroupMediaDelete(storage: ChannelStorage, objectKey: string): void {
  storage.sql.exec("DELETE FROM media_delete_outbox WHERE object_key = ?", objectKey);
}

export function failGroupMediaDelete(
  storage: ChannelStorage,
  objectKey: string,
  nowMs: number,
): void {
  const [row] = storage.sql
    .exec<{ attempts: number }>(
      "SELECT attempts FROM media_delete_outbox WHERE object_key = ?",
      objectKey,
    )
    .toArray();
  if (row === undefined) return;
  const delay = Math.min(DELETE_RETRY_MAX_MS, DELETE_RETRY_BASE_MS * 2 ** row.attempts);
  storage.sql.exec(
    "UPDATE media_delete_outbox SET attempts = attempts + 1, next_attempt_at = ? WHERE object_key = ?",
    new Date(nowMs + delay).toISOString(),
    objectKey,
  );
}

/** 媒体侧下一次要醒来的时刻：删除 outbox 最早一行，或最早过期的票据。 */
export function nextGroupMediaWorkAt(storage: ChannelStorage): number | null {
  const row = storage.sql
    .exec<{ at: string | null }>(
      `SELECT MIN(at) AS at FROM (
  SELECT MIN(next_attempt_at) AS at FROM media_delete_outbox
  UNION ALL SELECT MIN(expires_at) AS at FROM group_media_uploads
)`,
    )
    .one();
  return row.at === null ? null : Date.parse(row.at);
}

/**
 * 会话读（私密群 / staff 频道 / 签名回落）：读者读得到这个频道、消息未删且 visible、这一位确实有图 → 对象坐标；
 * 否则 null（Worker 回 404，不区分「不存在」与「无权」）。
 */
export function groupMediaObjectFor(
  storage: ChannelStorage,
  input: { readonly userId: string | null; readonly messageId: string; readonly position: number },
): { readonly objectKey: string; readonly mime: DmImageMime } | null {
  const [row] = storage.sql
    .exec<{
      object_key: string;
      mime: DmImageMime;
      audience: ChannelAudience;
      deleted_at: string | null;
      moderation: GroupMessageModeration;
    }>(
      `SELECT a.object_key, a.mime, c.audience, m.deleted_at, m.moderation
FROM group_messages m
JOIN group_channels c ON c.channel_id = m.channel_id
JOIN group_message_attachments a ON a.channel_id = m.channel_id AND a.seq = m.seq
WHERE m.message_id = ? AND a.position = ?`,
      input.messageId,
      input.position,
    )
    .toArray();
  // 已归档的消息（SIGLA-2296）：热窗口里没有了，图片元数据在归档表（抹除时随之删掉）。
  const archived =
    row === undefined
      ? storage.sql
          .exec<{
            object_key: string;
            mime: DmImageMime;
            audience: ChannelAudience;
            moderation: GroupMessageModeration;
          }>(
            `SELECT a.object_key, a.mime, c.audience, a.moderation
FROM group_archived_attachments a JOIN group_channels c ON c.channel_id = a.channel_id
WHERE a.message_id = ? AND a.position = ?`,
            input.messageId,
            input.position,
          )
          .toArray()[0]
      : undefined;
  const found = row ?? (archived === undefined ? undefined : { ...archived, deleted_at: null });
  if (found === undefined || found.deleted_at !== null || found.moderation !== "visible")
    return null;
  const reader = groupReaderOf(storage, input.userId);
  if (reader === null || !canReadGroupChannel(reader, found.audience)) return null;
  return { objectKey: found.object_key, mime: found.mime };
}

/** 一张待签的图。 */
export interface GroupMediaSigningTarget {
  readonly messageId: string;
  readonly position: number;
  readonly objectKey: string;
}

/**
 * 一批消息里能签公开 URL 的图（`groupMediaSignable`：公开群 + 全体成员频道 + visible + 未删）。
 * 群 DO 在视图出口（历史 / 发送回执 / 扇出）按它补 `url`；其余图的 `url` 保持 null。
 */
export function groupMediaSigningTargets(
  storage: ChannelStorage,
  messageIds: readonly string[],
): GroupMediaSigningTarget[] {
  const profile = readGroupProfileRow(storage);
  if (profile === null || messageIds.length === 0) return [];
  const placeholders = messageIds.map(() => "?").join(",");
  return storage.sql
    .exec<{
      message_id: string;
      position: number;
      object_key: string;
      audience: ChannelAudience;
      deleted_at: string | null;
      moderation: GroupMessageModeration;
    }>(
      `SELECT m.message_id, a.position, a.object_key, c.audience, m.deleted_at, m.moderation
FROM group_messages m
JOIN group_channels c ON c.channel_id = m.channel_id
JOIN group_message_attachments a ON a.channel_id = m.channel_id AND a.seq = m.seq
WHERE m.message_id IN (${placeholders})`,
      ...messageIds,
    )
    .toArray()
    .filter((row) =>
      groupMediaSignable({
        visibility: profile.visibility,
        audience: row.audience,
        moderation: row.moderation,
        deleted: row.deleted_at !== null,
      }),
    )
    .map((row) => ({
      messageId: row.message_id,
      position: row.position,
      objectKey: row.object_key,
    }));
}
