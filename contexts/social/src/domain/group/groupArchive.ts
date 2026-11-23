// 群消息热窗口与 R2 归档段的领域规则（ADR-0279 §6，SIGLA-2296）。纯函数，不碰存储：
//  * 封段判据：超过 72 小时（或热窗口字节超过 4 GB）的消息按频道封段，每段至多 1,000 个序号、跨度至多 1 小时；
//  * 段 key：`group-archive/<groupId>/<channelId>/<firstSeq>-<lastSeq>.r<redactRev>.ndjson.gz`，内容不可变，版本号进 key；
//  * 抹除：把已归档记录的正文 / 卡片 / 提及 / 图片 / 表情清掉，引用了它的记录的摘要一并清掉。
import type { DmImageMime } from "../dm/dmMedia";
import type { ChannelAudience, GroupVisibility } from "../social.types";
import type { GroupMessageView } from "../value-objects/groupProtocol";
import { GROUP_ARCHIVE_PREFIX, type GroupMessageModeration } from "./groupMedia";

/** 热窗口时长：超过 72 小时的消息封段外迁。 */
export const GROUP_HOT_WINDOW_MS = 72 * 60 * 60_000;
/** 热窗口字节上限：超过 4 GB 时不等 72 小时，从最老的段开始外迁。 */
export const GROUP_HOT_BYTES_LIMIT = 4 * 1024 ** 3;
/** 每段至多多少个序号。 */
export const GROUP_ARCHIVE_SEGMENT_MAX_SEQS = 1_000;
/** 每段的时间跨度上限（段内第一条起算）。 */
export const GROUP_ARCHIVE_SEGMENT_SPAN_MS = 60 * 60_000;

/** 封段候选：热窗口里最老的若干条（按序号升序、连续）。 */
export interface GroupArchiveCandidate {
  readonly seq: number;
  readonly createdAtMs: number;
}

export interface GroupArchiveSegmentRange {
  readonly firstSeq: number;
  readonly lastSeq: number;
}

/**
 * 下一段该不该封、封哪几条（从热窗口最老的一条起）。
 * 段 = 从第一条起、至多 1,000 条、且都落在第一条之后 1 小时内的那几条。满足任一条件才封：
 *  * 1,000 条已满，且最后一条已超过 72 小时；
 *  * 1 小时的段窗口整个落在 72 小时之前（之后不可能再有消息进这一段）；
 *  * 字节超限（`overBytes`）：不等时间，直接封最老的这一段。
 * 不满足 = null（等下一次）。调用方保证 `head` 不含频道最新的那一条（它永远留在热窗口，供群头预览）。
 */
export function groupArchiveSegmentOf(
  head: readonly GroupArchiveCandidate[],
  input: { readonly nowMs: number; readonly overBytes: boolean },
): GroupArchiveSegmentRange | null {
  const first = head[0];
  if (first === undefined) return null;
  const windowEnd = first.createdAtMs + GROUP_ARCHIVE_SEGMENT_SPAN_MS;
  let count = 0;
  for (const candidate of head) {
    if (count >= GROUP_ARCHIVE_SEGMENT_MAX_SEQS || candidate.createdAtMs >= windowEnd) break;
    count += 1;
  }
  const last = head[count - 1] ?? first;
  const cutoff = input.nowMs - GROUP_HOT_WINDOW_MS;
  const sealable =
    input.overBytes ||
    windowEnd <= cutoff ||
    (count === GROUP_ARCHIVE_SEGMENT_MAX_SEQS && last.createdAtMs <= cutoff);
  return sealable ? { firstSeq: first.seq, lastSeq: last.seq } : null;
}

/**
 * 热窗口最老一条为 `oldestCreatedAtMs` 时，最晚什么时刻它所在的段一定可以封（段窗口 1 小时 + 热窗口 72 小时）。
 * 群 DO 按它挂闹钟；段提前满 1,000 条的情况会更早可封，晚一点封不影响正确性。
 */
export function groupArchiveDueAt(oldestCreatedAtMs: number): number {
  return oldestCreatedAtMs + GROUP_ARCHIVE_SEGMENT_SPAN_MS + GROUP_HOT_WINDOW_MS;
}

/** 段对象的 R2 key。`redactRev` 每重写一次 +1：内容不可变，边缘可以按 key 长期缓存。 */
export function groupArchiveSegmentKey(input: {
  readonly groupId: string;
  readonly channelId: string;
  readonly firstSeq: number;
  readonly lastSeq: number;
  readonly redactRev: number;
}): string {
  return `${GROUP_ARCHIVE_PREFIX}${input.groupId}/${input.channelId}/${input.firstSeq}-${input.lastSeq}.r${input.redactRev}.ndjson.gz`;
}

/** 归档段里一张图的元数据：对象 key 只住私有桶与群 DO，出口转视图时去掉。 */
export interface GroupArchivedAttachment {
  readonly position: number;
  readonly mime: DmImageMime;
  readonly size: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly objectKey: string;
}

/** 归档段里的一行（NDJSON 一行一条）：消息视图 + 审核状态 + 图片对象 key（表情已汇总在视图里）。 */
export interface GroupArchivedMessage extends Omit<GroupMessageView, "attachments"> {
  readonly moderation: GroupMessageModeration;
  readonly attachments: readonly GroupArchivedAttachment[];
}

/** 一条按序号的抹除（审核删除）。 */
export interface GroupArchiveSeqErasure {
  readonly seq: number;
  readonly erasedAt: string;
}

/** 一条按发送者的抹除（账号注销）。 */
export interface GroupArchiveSenderErasure {
  readonly userId: string;
  readonly erasedAt: string;
}

/** 抹除记录列表 → 查表形状。 */
export function groupArchiveErasuresOf(input: {
  readonly seqs: readonly GroupArchiveSeqErasure[];
  readonly senders: readonly GroupArchiveSenderErasure[];
}): GroupArchiveErasures {
  return {
    seqs: new Map(input.seqs.map((item) => [item.seq, item.erasedAt])),
    senders: new Map(input.senders.map((item) => [item.userId, item.erasedAt])),
  };
}

/** 要抹除的内容：按序号（单条）与按发送者（注销），各带抹除时刻。 */
export interface GroupArchiveErasures {
  readonly seqs: ReadonlyMap<number, string>;
  readonly senders: ReadonlyMap<string, string>;
}

function erasedAtOf(record: GroupArchivedMessage, erasures: GroupArchiveErasures): string | null {
  return erasures.seqs.get(record.seq) ?? erasures.senders.get(record.senderId) ?? null;
}

/**
 * 抹除已归档的记录（读路径与段重写共用，幂等）：被抹的那条只留墓碑（正文、卡片载荷、提及、图片、表情、它自己的引用摘要
 * 全清，`deletedAt` 取原删除时刻或抹除时刻）；引用了被抹消息的记录，摘要清空并标「原消息已删除」。
 * 返回抹完的记录与要删的图片对象 key。
 */
export function redactGroupArchivedMessages(
  records: readonly GroupArchivedMessage[],
  erasures: GroupArchiveErasures,
): {
  readonly records: GroupArchivedMessage[];
  readonly releasedObjectKeys: string[];
  /** 抹完与原来逐字节相同（这段里没有要抹的）：重写时不必写新对象。 */
  readonly unchanged: boolean;
} {
  if (erasures.seqs.size === 0 && erasures.senders.size === 0)
    return { records: [...records], releasedObjectKeys: [], unchanged: true };
  const released: string[] = [];
  const erasedSeqs = new Set<number>();
  for (const record of records)
    if (erasedAtOf(record, erasures) !== null) erasedSeqs.add(record.seq);
  const quotesErased = (record: GroupArchivedMessage) =>
    record.replyTo !== null &&
    (erasures.seqs.has(record.replyTo.seq) ||
      erasedSeqs.has(record.replyTo.seq) ||
      erasures.senders.has(record.replyTo.senderId));
  const result = records.map((record): GroupArchivedMessage => {
    const erasedAt = erasedAtOf(record, erasures);
    if (erasedAt !== null) {
      for (const attachment of record.attachments) released.push(attachment.objectKey);
      return {
        ...record,
        body: null,
        deletedAt: record.deletedAt ?? erasedAt,
        replyTo: record.replyTo === null ? null : { ...record.replyTo, body: null },
        reactions: [],
        mentions: [],
        cashtags: [],
        attachments: [],
        card: null,
      };
    }
    if (quotesErased(record) && record.replyTo !== null)
      return { ...record, replyTo: { ...record.replyTo, body: null, deleted: true } };
    return record;
  });
  return {
    records: result,
    releasedObjectKeys: released,
    unchanged: JSON.stringify(result) === JSON.stringify(records),
  };
}

/**
 * 历史读计划（群 DO → Worker）：热窗口不够一页时，`before` 之前还要 `need` 条，从这些段（新到旧）里取。
 * 抹除里带着还没重写进段的那些（读路径立即生效）；可见性 / 受众决定 Worker 能不能给图片签公开 URL。
 */
export interface GroupArchiveReadPlan {
  readonly groupId: string;
  readonly channelId: string;
  /** 只取序号小于它的。 */
  readonly before: number;
  readonly need: number;
  readonly segments: readonly {
    readonly key: string;
    readonly firstSeq: number;
    readonly lastSeq: number;
  }[];
  readonly erasedSeqs: readonly GroupArchiveSeqErasure[];
  readonly erasedSenders: readonly GroupArchiveSenderErasure[];
  readonly visibility: GroupVisibility;
  readonly audience: ChannelAudience;
  /** 读这段历史的人（null = 访客）：`held` 消息只对作者展开，其余人折叠。 */
  readonly viewerId: string | null;
}
