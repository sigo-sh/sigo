// 群热窗口归档（ADR-0279 §6 §7，SIGLA-2296）：全部跑在群 DO 的 `ChannelStorage` 上，R2 读写由壳做。
//  * 封段两步：`beginGroupArchiveSegment` 记 `sealing`（这段从此只读）→ 壳写 R2 → `commitGroupArchiveSegment`
//    同一事务改 `sealed`、搬图片元数据、删热窗口行。写 R2 失败就留在 `sealing`，下次闹钟重试；
//  * 读：热窗口不够一页时 `groupHistoryFor` 给出 R2 读计划（段 key + 尚未重写进段的抹除），Worker 直读 R2 补齐；
//  * 抹除（`groupArchiveErasure`）：已归档的先记一笔、标段待重写，再由 `nextGroupArchiveRewrite` → 壳重写 R2 → `commitGroupArchiveRewrite`（`redactRev + 1`、旧对象进删除 outbox）。
import {
  GROUP_ARCHIVE_SEGMENT_MAX_SEQS,
  GROUP_HOT_BYTES_LIMIT,
  groupArchiveDueAt,
  groupArchiveSegmentKey,
  groupArchiveSegmentOf,
  type GroupArchiveCandidate,
  type GroupArchivedMessage,
  type GroupArchiveReadPlan,
  type GroupArchiveSenderErasure,
  type GroupArchiveSeqErasure,
} from "../../domain/group/groupArchive";
import type { ChannelAudience } from "../../domain/social.types";
import {
  GROUP_HISTORY_PAGE_SIZE,
  type GroupMessagePage,
} from "../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";
import { readGroupProfileRow } from "./groupAuthority";
import { enqueueGroupObjectDelete } from "./groupMedia";
import { groupArchiveRecordsBetween, groupMessagesBefore } from "./groupMessages";

/** 旧段对象晚一点删：拿着旧读计划的 Worker 还能读完这一页（抹除在读路径上另有一层，不靠旧对象消失）。 */
export const GROUP_ARCHIVE_OLD_OBJECT_GRACE_MS = 10 * 60_000;
/** 一次闹钟里至多封 / 重写几段（每段一次 R2 写，别让一次闹钟拖太久；没做完立即续挂）。 */
export const GROUP_ARCHIVE_WORK_PER_ALARM = 8;

interface SegmentRow extends SqlRow {
  readonly channel_id: string;
  readonly first_seq: number;
  readonly last_seq: number;
  readonly state: "sealing" | "sealed";
  readonly redact_rev: number;
  readonly dirty_rev: number;
  readonly rewritten_rev: number;
}

const SEGMENT_COLUMNS =
  "channel_id, first_seq, last_seq, state, redact_rev, dirty_rev, rewritten_rev";

/** 一段要写进 R2 的内容（封段或重写）。 */
export interface GroupArchiveSegmentWork {
  readonly channelId: string;
  readonly firstSeq: number;
  readonly lastSeq: number;
  /** 写到这个 key。 */
  readonly objectKey: string;
}

function groupIdOf(storage: ChannelStorage): string | null {
  return readGroupProfileRow(storage)?.group_id ?? null;
}

/** 本频道已封进 R2 的最后一个序号（0 = 还没有）。`sealing` 的段还在热窗口里，不算。 */
function sealedThrough(storage: ChannelStorage, channelId: string): number {
  return (
    storage.sql
      .exec<{ n: number | null }>(
        "SELECT MAX(last_seq) AS n FROM group_archive_segments WHERE channel_id = ? AND state = 'sealed'",
        channelId,
      )
      .one().n ?? 0
  );
}

/** 这条消息已经（或正在）归档：只读，不能编辑、不能点表情（ADR-0279 §6）。 */
export function groupMessageArchived(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
): boolean {
  return (
    storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM group_archive_segments WHERE channel_id = ? AND ? BETWEEN first_seq AND last_seq",
        channelId,
        seq,
      )
      .one().n > 0
  );
}

/**
 * 已封进 R2、热窗口里已没有这一行的消息：它所在段的当前 key（壳据此读出记录，作者撤回时判归属）。
 * 还在热窗口（未归档或正在封）/ 不存在 = null。
 */
export function groupArchivedSegmentKeyOf(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
): string | null {
  const groupId = groupIdOf(storage);
  if (groupId === null || !Number.isSafeInteger(seq)) return null;
  const hot = storage.sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM group_messages WHERE channel_id = ? AND seq = ?",
      channelId,
      seq,
    )
    .one().n;
  if (hot > 0) return null;
  const [row] = storage.sql
    .exec<SegmentRow>(
      `SELECT ${SEGMENT_COLUMNS} FROM group_archive_segments
WHERE channel_id = ? AND state = 'sealed' AND ? BETWEEN first_seq AND last_seq`,
      channelId,
      seq,
    )
    .toArray();
  return row === undefined ? null : segmentWorkOf(groupId, row).objectKey;
}

// ── 封段 ──

function segmentWorkOf(groupId: string, row: SegmentRow): GroupArchiveSegmentWork {
  return {
    channelId: row.channel_id,
    firstSeq: row.first_seq,
    lastSeq: row.last_seq,
    objectKey: groupArchiveSegmentKey({
      groupId,
      channelId: row.channel_id,
      firstSeq: row.first_seq,
      lastSeq: row.last_seq,
      redactRev: row.redact_rev,
    }),
  };
}

function hotBytesTotal(storage: ChannelStorage): number {
  return (
    storage.sql.exec<{ n: number | null }>("SELECT SUM(hot_bytes) AS n FROM group_channels").one()
      .n ?? 0
  );
}

/** 某频道热窗口里最老的封段候选：已封 / 正在封的之后、最新一条之前（最新一条永远留在热窗口供群头预览）。 */
function hotCandidates(
  storage: ChannelStorage,
  channelId: string,
  limit: number,
): GroupArchiveCandidate[] {
  return storage.sql
    .exec<{ seq: number; created_at: string }>(
      `SELECT m.seq, m.created_at FROM group_messages m
WHERE m.channel_id = ?
  AND m.seq > COALESCE((SELECT MAX(last_seq) FROM group_archive_segments WHERE channel_id = m.channel_id), 0)
  AND m.seq < (SELECT last_seq FROM group_channels WHERE channel_id = m.channel_id)
ORDER BY m.seq LIMIT ?`,
      channelId,
      limit,
    )
    .toArray()
    .map((row) => ({ seq: row.seq, createdAtMs: Date.parse(row.created_at) }));
}

function channelIds(storage: ChannelStorage): string[] {
  return storage.sql
    .exec<{ channel_id: string }>(
      "SELECT channel_id FROM group_channels ORDER BY position, channel_id",
    )
    .toArray()
    .map((row) => row.channel_id);
}

/**
 * 开始封下一段：先续上次没写成的 `sealing` 段；否则按封段判据挑一段、记成 `sealing`（从此只读）。
 * 返回要写进 R2 的内容；没有可封的 = null。
 */
export function beginGroupArchiveSegment(
  storage: ChannelStorage,
  input: { readonly nowMs: number; readonly now: string },
): { readonly work: GroupArchiveSegmentWork; readonly records: GroupArchivedMessage[] } | null {
  return storage.transactionSync(() => {
    const groupId = groupIdOf(storage);
    if (groupId === null) return null;
    let [segment] = storage.sql
      .exec<SegmentRow>(
        `SELECT ${SEGMENT_COLUMNS} FROM group_archive_segments WHERE state = 'sealing' ORDER BY channel_id, first_seq LIMIT 1`,
      )
      .toArray();
    if (segment === undefined) {
      const overBytes = hotBytesTotal(storage) > GROUP_HOT_BYTES_LIMIT;
      for (const channelId of channelIds(storage)) {
        const range = groupArchiveSegmentOf(
          hotCandidates(storage, channelId, GROUP_ARCHIVE_SEGMENT_MAX_SEQS),
          { nowMs: input.nowMs, overBytes },
        );
        if (range === null) continue;
        segment = storage.sql
          .exec<SegmentRow>(
            `INSERT INTO group_archive_segments (channel_id, first_seq, last_seq, state, created_at)
VALUES (?, ?, ?, 'sealing', ?) RETURNING ${SEGMENT_COLUMNS}`,
            channelId,
            range.firstSeq,
            range.lastSeq,
            input.now,
          )
          .one();
        break;
      }
    }
    if (segment === undefined) return null;
    return {
      work: segmentWorkOf(groupId, segment),
      records: groupArchiveRecordsBetween(
        storage,
        segment.channel_id,
        segment.first_seq,
        segment.last_seq,
      ),
    };
  });
}

/**
 * R2 已写好：同一事务里改 `sealed`、把图片元数据搬到归档表（会话读 / 抹除删对象要用）、删掉这段的热窗口行。
 * 段已不在 `sealing`（并发提交过）= false。
 */
export function commitGroupArchiveSegment(
  storage: ChannelStorage,
  input: {
    readonly channelId: string;
    readonly firstSeq: number;
    readonly lastSeq: number;
    readonly now: string;
  },
): boolean {
  return storage.transactionSync(() => {
    const updated = storage.sql
      .exec<{ first_seq: number }>(
        `UPDATE group_archive_segments SET state = 'sealed', sealed_at = ?
WHERE channel_id = ? AND first_seq = ? AND last_seq = ? AND state = 'sealing' RETURNING first_seq`,
        input.now,
        input.channelId,
        input.firstSeq,
        input.lastSeq,
      )
      .toArray();
    if (updated.length === 0) return false;
    const range = [input.channelId, input.firstSeq, input.lastSeq] as const;
    storage.sql.exec(
      `INSERT INTO group_archived_attachments (message_id, position, channel_id, seq, sender_id, object_key, mime, moderation)
SELECT m.message_id, a.position, a.channel_id, a.seq, m.sender_id, a.object_key, a.mime, m.moderation
FROM group_message_attachments a JOIN group_messages m ON m.channel_id = a.channel_id AND m.seq = a.seq
WHERE a.channel_id = ? AND a.seq BETWEEN ? AND ?`,
      ...range,
    );
    storage.sql.exec(
      "DELETE FROM group_message_attachments WHERE channel_id = ? AND seq BETWEEN ? AND ?",
      ...range,
    );
    storage.sql.exec(
      "DELETE FROM group_message_reactions WHERE channel_id = ? AND seq BETWEEN ? AND ?",
      ...range,
    );
    storage.sql.exec(
      "DELETE FROM group_messages WHERE channel_id = ? AND seq BETWEEN ? AND ?",
      ...range,
    );
    return true;
  });
}

/** 序号不超过 `throughSeq` 的抹除（引用只会指向更早的消息）+ 全部按发送者的抹除。 */
function archiveErasuresFor(
  storage: ChannelStorage,
  channelId: string,
  throughSeq: number,
): { seqs: GroupArchiveSeqErasure[]; senders: GroupArchiveSenderErasure[] } {
  return {
    seqs: storage.sql
      .exec<{ seq: number; erased_at: string }>(
        "SELECT seq, erased_at FROM group_archive_erasures WHERE channel_id = ? AND seq <= ? ORDER BY seq",
        channelId,
        throughSeq,
      )
      .toArray()
      .map((row) => ({ seq: row.seq, erasedAt: row.erased_at })),
    senders: storage.sql
      .exec<{ user_id: string; erased_at: string }>(
        "SELECT user_id, erased_at FROM group_archive_erased_senders ORDER BY user_id",
      )
      .toArray()
      .map((row) => ({ userId: row.user_id, erasedAt: row.erased_at })),
  };
}

/** 频道受众（频道不存在按全体成员算；调用方已判过存在）。 */
export function groupChannelAudience(storage: ChannelStorage, channelId: string): ChannelAudience {
  return (
    storage.sql
      .exec<{ audience: ChannelAudience }>(
        "SELECT audience FROM group_channels WHERE channel_id = ? AND deleted_at IS NULL",
        channelId,
      )
      .toArray()[0]?.audience ?? "members"
  );
}

// ── 重写 ──

/** 一次段重写：旧 key、新 key 与要应用的抹除。 */
export interface GroupArchiveRewriteJob {
  readonly channelId: string;
  readonly firstSeq: number;
  readonly lastSeq: number;
  readonly redactRev: number;
  readonly dirtyRev: number;
  readonly fromKey: string;
  readonly toKey: string;
  readonly erasures: {
    readonly seqs: readonly GroupArchiveSeqErasure[];
    readonly senders: readonly GroupArchiveSenderErasure[];
  };
}

/** 下一段待重写的段（有抹除还没写进 R2 的已封段）：旧 key、新 key 与要应用的抹除。没有 = null。 */
export function nextGroupArchiveRewrite(storage: ChannelStorage): GroupArchiveRewriteJob | null {
  const groupId = groupIdOf(storage);
  if (groupId === null) return null;
  const [row] = storage.sql
    .exec<SegmentRow>(
      `SELECT ${SEGMENT_COLUMNS} FROM group_archive_segments
WHERE state = 'sealed' AND dirty_rev > rewritten_rev ORDER BY channel_id, first_seq LIMIT 1`,
    )
    .toArray();
  if (row === undefined) return null;
  const key = (redactRev: number) =>
    groupArchiveSegmentKey({
      groupId,
      channelId: row.channel_id,
      firstSeq: row.first_seq,
      lastSeq: row.last_seq,
      redactRev,
    });
  return {
    channelId: row.channel_id,
    firstSeq: row.first_seq,
    lastSeq: row.last_seq,
    redactRev: row.redact_rev,
    dirtyRev: row.dirty_rev,
    fromKey: key(row.redact_rev),
    toKey: key(row.redact_rev + 1),
    erasures: archiveErasuresFor(storage, row.channel_id, row.last_seq),
  };
}

/**
 * 重写完成：`redactRev + 1`（新 key 生效），旧对象与被抹的图片进删除 outbox；重写期间又来了新的抹除
 *（`dirty_rev` 变了）就仍待重写。`unchanged` = 内容没变、没写新对象：只追上 `rewritten_rev`，不换 key。
 * 不再有待重写的段时，清掉已经物理落地的抹除记录（不留永久覆盖表）。
 */
export function commitGroupArchiveRewrite(
  storage: ChannelStorage,
  input: {
    readonly channelId: string;
    readonly firstSeq: number;
    readonly redactRev: number;
    readonly dirtyRev: number;
    readonly fromKey: string;
    readonly releasedObjectKeys: readonly string[];
    readonly unchanged: boolean;
    readonly now: string;
    readonly nowMs: number;
  },
): boolean {
  return storage.transactionSync(() => {
    const updated = storage.sql
      .exec<SegmentRow>(
        `UPDATE group_archive_segments SET redact_rev = redact_rev + ?, rewritten_rev = MAX(rewritten_rev, ?)
WHERE channel_id = ? AND first_seq = ? AND redact_rev = ? RETURNING ${SEGMENT_COLUMNS}`,
        input.unchanged ? 0 : 1,
        input.dirtyRev,
        input.channelId,
        input.firstSeq,
        input.redactRev,
      )
      .toArray();
    const segment = updated[0];
    if (segment === undefined) return false;
    if (!input.unchanged)
      enqueueGroupObjectDelete(
        storage,
        input.fromKey,
        new Date(input.nowMs + GROUP_ARCHIVE_OLD_OBJECT_GRACE_MS).toISOString(),
      );
    for (const key of input.releasedObjectKeys) enqueueGroupObjectDelete(storage, key, input.now);
    // 本频道的段都已重写：抹除都已物理落进段，删掉记录（引用它的后续段也在本频道里，一起算）。
    const channelPending = storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM group_archive_segments WHERE channel_id = ? AND dirty_rev > rewritten_rev",
        segment.channel_id,
      )
      .one().n;
    if (channelPending === 0)
      storage.sql.exec(
        "DELETE FROM group_archive_erasures WHERE channel_id = ?",
        segment.channel_id,
      );
    const pending = storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM group_archive_segments WHERE dirty_rev > rewritten_rev",
      )
      .one().n;
    if (pending === 0) storage.sql.exec("DELETE FROM group_archive_erased_senders");
    return true;
  });
}

// ── 闹钟 ──

/**
 * 归档侧下一次要醒来的时刻：有没写完的段 / 待重写 / 字节超限 = 现在；否则各频道热窗口最老一条的到期时刻里最早的。
 * 没有任何候选 = null。
 */
export function nextGroupArchiveAt(storage: ChannelStorage, nowMs: number): number | null {
  const pending = storage.sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM group_archive_segments WHERE state = 'sealing' OR dirty_rev > rewritten_rev",
    )
    .one().n;
  if (pending > 0 || hotBytesTotal(storage) > GROUP_HOT_BYTES_LIMIT) return nowMs;
  let next: number | null = null;
  for (const channelId of channelIds(storage)) {
    const [oldest] = hotCandidates(storage, channelId, 1);
    if (oldest === undefined) continue;
    const due = groupArchiveDueAt(oldest.createdAtMs);
    next = next === null ? due : Math.min(next, due);
  }
  return next;
}

// ── 读 ──

/** 读历史：热窗口一页 + （不够时）R2 读计划。 */
export interface GroupHistoryResult extends GroupMessagePage {
  /** 热窗口不够一页、更早的已在 R2：Worker 按它直读段补齐（null = 不用补）。 */
  readonly archive: GroupArchiveReadPlan | null;
}

/**
 * 历史 keyset 分页（ADR-0279 §7）：先读热窗口；不够一页且更早的已归档，就给出读计划——覆盖 `before` 之前所需条数的
 * 段 key（新到旧）与尚未重写进段的抹除，Worker 直读 R2 补齐，消息正文不经群 DO。读不到这个频道 = null。
 */
export function groupHistoryFor(
  storage: ChannelStorage,
  input: {
    readonly userId: string | null;
    readonly channelId: string;
    readonly before: number | null;
    readonly limit: number;
  },
): GroupHistoryResult | null {
  const page = groupMessagesBefore(storage, input);
  if (page === null) return null;
  if (page.hasOlder) return { ...page, archive: null };
  const archivedThrough = sealedThrough(storage, input.channelId);
  const coldBefore = Math.min(
    page.messages[0]?.seq ?? input.before ?? Number.MAX_SAFE_INTEGER,
    archivedThrough + 1,
  );
  if (archivedThrough === 0 || coldBefore <= 1) return { ...page, archive: null };
  const limit = Math.max(1, Math.min(input.limit, GROUP_HISTORY_PAGE_SIZE));
  const need = Math.max(0, limit - page.messages.length);
  if (need === 0) return { ...page, hasOlder: true, archive: null };
  const profile = readGroupProfileRow(storage);
  if (profile === null) return null;
  const audience = groupChannelAudience(storage, input.channelId);
  const segments: { key: string; firstSeq: number; lastSeq: number }[] = [];
  let covered = 0;
  for (const row of storage.sql
    .exec<SegmentRow>(
      `SELECT ${SEGMENT_COLUMNS} FROM group_archive_segments
WHERE channel_id = ? AND state = 'sealed' AND first_seq < ? ORDER BY first_seq DESC`,
      input.channelId,
      coldBefore,
    )
    .toArray()) {
    // 多拿一条判断还有没有更早的。
    if (covered > need) break;
    segments.push({
      key: groupArchiveSegmentKey({
        groupId: profile.group_id,
        channelId: row.channel_id,
        firstSeq: row.first_seq,
        lastSeq: row.last_seq,
        redactRev: row.redact_rev,
      }),
      firstSeq: row.first_seq,
      lastSeq: row.last_seq,
    });
    covered += Math.min(row.last_seq, coldBefore - 1) - row.first_seq + 1;
  }
  const erasures = archiveErasuresFor(storage, input.channelId, coldBefore - 1);
  return {
    ...page,
    hasOlder: false,
    archive: {
      groupId: profile.group_id,
      channelId: input.channelId,
      before: coldBefore,
      need,
      segments,
      erasedSeqs: erasures.seqs,
      erasedSenders: erasures.senders,
      visibility: profile.visibility,
      audience,
      viewerId: input.userId,
    },
  };
}
