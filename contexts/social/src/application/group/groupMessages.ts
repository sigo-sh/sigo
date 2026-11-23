// 群消息的定序、落库与历史（ADR-0279 §1 §6 §7，SIGLA-2289；回复 / 表情 SIGLA-2292）：群 DO 是本群所有频道的唯一定序点。
// 发送先现场判资格（R1，`groupPostDenialOf`），再在同一事务里 bump 频道序号 + 插消息 + 记活跃；返回后壳才广播（先落库再广播）。
// `clientMessageId` 是幂等键：同一发送者在同一频道重发同一条，原样回第一次落库的那条、不再广播。
// 引用回复把「被回复者 + 120 字摘要」快照写进消息行；原消息删后由读路径现查删态，壳显示「原消息已删除」。
import { normalizeGroupCashtags } from "../../domain/cashtags";
import {
  dmCardPreviewOf,
  parseDmCard,
  type DmCard,
  type DmCardInput,
} from "../../domain/dm/dmCard";
import { DM_IMAGE_ONLY_BODY, isDmImageOnlyBody, type DmImageMime } from "../../domain/dm/dmMedia";
import type {
  GroupArchivedAttachment,
  GroupArchivedMessage,
} from "../../domain/group/groupArchive";
import { canReadGroupChannel, groupPostDenialOf } from "../../domain/group/groupChannels";
import { CLIENT_MESSAGE_ID_PATTERN } from "../../domain/group/groupIdentity";
import { groupLinkEntitiesOf } from "../../domain/group/groupLinks";
import { groupMentionRecipients, normalizeGroupMentions } from "../../domain/group/groupMentions";
import { foldGroupHeldMessage } from "../../domain/group/groupModeration";
import { groupRaidRestrictedOf } from "../../domain/group/groupRaid";
import {
  groupDuplicateKeyOf,
  groupSendDecisionOf,
  type GroupRateBucketState,
} from "../../domain/group/groupSendRules";
import type {
  CardKind,
  ChannelAudience,
  ChannelPostPolicy,
  GroupRole,
} from "../../domain/social.types";
import { MESSAGE_BODY_MAX_LENGTH } from "../../domain/socialRules";
import {
  GROUP_HISTORY_PAGE_SIZE,
  GROUP_REPLY_PREVIEW_LENGTH,
  GROUP_SYSTEM_SENDER_ID,
  type GroupAttachmentView,
  type GroupCashtagEntity,
  type GroupMentionEntity,
  type GroupMessagePage,
  type GroupMessageView,
  type GroupReactionView,
  type GroupReplyRef,
  type GroupRpcError,
  type GroupSystemMessageKind,
} from "../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";
import {
  groupReaderOf,
  noteGroupActivity,
  projectGroupMembership,
  readGroupProfileRow,
} from "./groupAuthority";
import { attachGroupUploads, groupAttachmentsOf, resolveGroupAttachmentTokens } from "./groupMedia";
import { enqueueGroupMention } from "./groupMentionOutbox";
import {
  groupContentFactsOf,
  groupLinksJsonOf,
  groupLinksOf,
  readGroupRaidState,
} from "./groupModerationSettings";
import {
  groupMemberSendStateOf,
  groupModerationConfig,
  noteGroupSendAccepted,
  noteGroupSendDenied,
  readGroupChannelSentAt,
  readGroupSendState,
} from "./groupSendState";
import { recordAutoModTimeout } from "./moderation/groupGovernanceStore";

interface MessageRow extends SqlRow {
  readonly channel_id: string;
  readonly seq: number;
  readonly message_id: string;
  readonly sender_id: string;
  readonly kind: "text" | "card" | "system";
  readonly body: string | null;
  readonly created_at: string;
  readonly edited_at: string | null;
  readonly deleted_at: string | null;
  readonly reply_to_seq: number | null;
  readonly reply_sender_id: string | null;
  readonly reply_preview: string | null;
  readonly reply_deleted: number;
  readonly mentions_json: string | null;
  readonly cashtags_json: string | null;
  readonly card_kind: string | null;
  readonly card_ref: string | null;
  readonly card_payload_json: string | null;
  readonly system_kind: GroupSystemMessageKind | null;
  /** 新的系统提示种类（v13；`system_kind` 的 CHECK 只认 rules，故另开一列）。 */
  readonly system_notice_kind: GroupSystemMessageKind | null;
  readonly links_json: string | null;
  /** 审核状态（v5）与标待审时刻（v14，SIGLA-2305）。 */
  readonly moderation: "visible" | "held" | "removed";
  readonly held_at: string | null;
}

const MESSAGE_COLUMNS =
  "channel_id, seq, message_id, sender_id, kind, body, created_at, edited_at, deleted_at, reply_to_seq, reply_sender_id, reply_preview, reply_deleted, mentions_json, cashtags_json, card_kind, card_ref, card_payload_json, system_kind, system_notice_kind, links_json, moderation, held_at";

/** 存的提及 JSON → entity（已删的消息不再暴露提及区间：正文都没了）。 */
function mentionsOf(row: MessageRow): readonly GroupMentionEntity[] {
  if (row.mentions_json === null || row.deleted_at !== null) return [];
  return JSON.parse(row.mentions_json) as GroupMentionEntity[];
}

/** 存的币种标签 JSON → entity（同一口径：删掉的消息不再暴露区间）。 */
function cashtagsOf(row: MessageRow): readonly GroupCashtagEntity[] {
  if (row.cashtags_json === null || row.deleted_at !== null) return [];
  return JSON.parse(row.cashtags_json) as GroupCashtagEntity[];
}

interface ReactionRow extends SqlRow {
  readonly channel_id: string;
  readonly seq: number;
  readonly user_id: string;
  readonly emoji: string;
}

/** 一批消息的表情（每个频道一条 SQL，按 first-seen 聚合；组内按 userId 升序，稳定可 diff）。 */
function reactionsOf(
  storage: ChannelStorage,
  rows: readonly MessageRow[],
): Map<string, readonly GroupReactionView[]> {
  const grouped = new Map<string, Map<string, string[]>>();
  const byChannel = new Map<string, number[]>();
  for (const row of rows) {
    const seqs = byChannel.get(row.channel_id) ?? [];
    seqs.push(row.seq);
    byChannel.set(row.channel_id, seqs);
  }
  for (const [channelId, seqs] of byChannel) {
    const placeholders = seqs.map(() => "?").join(",");
    for (const row of storage.sql
      .exec<ReactionRow>(
        `SELECT channel_id, seq, user_id, emoji FROM group_message_reactions
WHERE channel_id = ? AND seq IN (${placeholders})
ORDER BY created_at, user_id, emoji`,
        channelId,
        ...seqs,
      )
      .toArray()) {
      const key = `${row.channel_id}:${row.seq}`;
      const byEmoji = grouped.get(key) ?? new Map<string, string[]>();
      const users = byEmoji.get(row.emoji) ?? [];
      if (!users.includes(row.user_id)) users.push(row.user_id);
      byEmoji.set(row.emoji, users);
      grouped.set(key, byEmoji);
    }
  }
  return new Map(
    [...grouped].map(([key, byEmoji]) => [
      key,
      [...byEmoji].map(([emoji, userIds]) => ({ emoji, userIds: [...userIds].sort() })),
    ]),
  );
}

/** 引用目标里已被撤回的那些 `seq`（同频道一次查；快照正文保留在消息行，删态现查）。 */
function deletedReplySeqs(
  storage: ChannelStorage,
  channelId: string,
  rows: readonly MessageRow[],
): Set<number> {
  const seqs = [
    ...new Set(rows.map((row) => row.reply_to_seq).filter((seq): seq is number => seq !== null)),
  ];
  if (seqs.length === 0) return new Set();
  const placeholders = seqs.map(() => "?").join(",");
  return new Set(
    storage.sql
      .exec<{ seq: number }>(
        `SELECT seq FROM group_messages WHERE channel_id = ? AND seq IN (${placeholders}) AND deleted_at IS NOT NULL`,
        channelId,
        ...seqs,
      )
      .toArray()
      .map((row) => row.seq),
  );
}

function replyOf(row: MessageRow, deleted: boolean): GroupReplyRef | null {
  if (row.reply_to_seq === null) return null;
  return {
    seq: row.reply_to_seq,
    senderId: row.reply_sender_id ?? "",
    body: row.reply_preview,
    deleted,
  };
}

/**
 * 卡片快照的读路径（SIGLA-2295）：旧行（没有卡片列）/ 坏载荷按「这是一张卡片但看不了」读，
 * 壳按 `cardKind` 画占位（与私信同一套容错）。
 */
function cardOf(row: MessageRow): { readonly card: DmCard | null; readonly kind: CardKind | null } {
  if (row.card_kind === null) return { card: null, kind: null };
  const kind = row.card_kind as CardKind;
  // 撤回后载荷已清（仍记得「这是一张卡片」）；读不到载荷同样只给占位。
  if (row.deleted_at !== null || row.card_payload_json === null) return { card: null, kind };
  let payload: unknown;
  try {
    payload = JSON.parse(row.card_payload_json);
  } catch {
    return { card: null, kind };
  }
  const parsed = parseDmCard(kind, row.card_ref ?? "", payload);
  return parsed.ok ? { card: parsed.card, kind } : { card: null, kind };
}

/** 一条消息在列表里的摘要（引用快照 / 通知预览）：卡片给「Position · BTC」这种稳定摘要。 */
function previewOfRow(row: MessageRow): string | null {
  if (row.body !== null && !isDmImageOnlyBody(row.body)) return groupReplyPreviewOf(row.body);
  const { card } = cardOf(row);
  return card === null ? null : dmCardPreviewOf(card);
}

/** 库里的正文 → 视图正文：纯图片消息的哨兵正文折成 null（同私信，schema 要求 text 消息正文非空）。 */
export function groupBodyOf(body: string | null): string | null {
  return body === null || isDmImageOnlyBody(body) ? null : body;
}

function viewOf(
  row: MessageRow,
  reactions: readonly GroupReactionView[],
  replyDeleted: boolean,
  attachments: readonly GroupAttachmentView[],
  senderRole: GroupRole | null,
): GroupMessageView {
  const { card, kind: cardKind } = cardOf(row);
  const systemKind = row.system_kind ?? row.system_notice_kind;
  return {
    id: row.message_id,
    channelId: row.channel_id,
    seq: row.seq,
    senderId: row.sender_id,
    // 系统消息不是成员，角色恒 null（ADR-0282 §7：徽章只给真人）。
    senderRole: row.kind === "system" ? null : senderRole,
    kind: row.kind === "system" ? "system" : cardKind === null ? "text" : "card",
    ...(systemKind === null ? {} : { systemKind }),
    body: groupBodyOf(row.body),
    createdAt: row.created_at,
    editedAt: row.edited_at,
    deletedAt: row.deleted_at,
    moderation: row.moderation,
    replyTo: replyOf(row, replyDeleted),
    reactions,
    mentions: mentionsOf(row),
    cashtags: cashtagsOf(row),
    // 外链 entity（SIGLA-2303）：已删消息不再暴露（正文都没了）。
    links: row.deleted_at === null ? groupLinksOf(row.links_json) : [],
    attachments: row.deleted_at === null ? attachments : [],
    card,
    cardKind,
  };
}

/** 行集合 → 视图（表情与引用删态各一次查齐，避免逐条 N+1）。同一批必须是同一个频道。 */
function groupMessageViewsOf(
  storage: ChannelStorage,
  rows: readonly MessageRow[],
): GroupMessageView[] {
  if (rows.length === 0) return [];
  const channelId = rows[0]?.channel_id ?? "";
  const reactions = reactionsOf(storage, rows);
  const deleted = deletedReplySeqs(storage, channelId, rows);
  const attachments = groupAttachmentsOf(
    storage,
    channelId,
    rows.map((row) => row.seq),
  );
  const roles = senderRolesOf(storage, rows);
  return rows.map((row) =>
    viewOf(
      row,
      reactions.get(`${row.channel_id}:${row.seq}`) ?? [],
      row.reply_to_seq !== null && (row.reply_deleted === 1 || deleted.has(row.reply_to_seq)),
      attachments.get(row.seq) ?? [],
      roles.get(row.sender_id) ?? null,
    ),
  );
}

/** 一批消息的发送者在本群的当前角色（一次查齐；系统发送者不查）。 */
function senderRolesOf(
  storage: ChannelStorage,
  rows: readonly MessageRow[],
): Map<string, GroupRole> {
  const ids = [
    ...new Set(rows.map((row) => row.sender_id).filter((id) => id !== GROUP_SYSTEM_SENDER_ID)),
  ];
  if (ids.length === 0) return new Map();
  const placeholders = ids.map(() => "?").join(",");
  return new Map(
    storage.sql
      .exec<{ user_id: string; role: GroupRole }>(
        `SELECT user_id, role FROM group_members WHERE user_id IN (${placeholders})`,
        ...ids,
      )
      .toArray()
      .map((row) => [row.user_id, row.role]),
  );
}

/**
 * 一段热窗口消息 → 归档记录（SIGLA-2296）：视图 + 审核状态 + 图片对象 key。同一频道、按 seq 升序。
 * 只给群 DO 封段用：对象 key 不出私有桶，出口转视图时去掉。
 */
export function groupArchiveRecordsBetween(
  storage: ChannelStorage,
  channelId: string,
  firstSeq: number,
  lastSeq: number,
): GroupArchivedMessage[] {
  const rows = storage.sql
    .exec<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM group_messages WHERE channel_id = ? AND seq BETWEEN ? AND ? ORDER BY seq`,
      channelId,
      firstSeq,
      lastSeq,
    )
    .toArray();
  const views = groupMessageViewsOf(storage, rows);
  const objects = new Map<string, GroupArchivedAttachment[]>();
  for (const row of storage.sql
    .exec<{
      seq: number;
      position: number;
      object_key: string;
      mime: DmImageMime;
      size: number;
      width: number | null;
      height: number | null;
    }>(
      `SELECT seq, position, object_key, mime, size, width, height FROM group_message_attachments
WHERE channel_id = ? AND seq BETWEEN ? AND ? ORDER BY seq, position`,
      channelId,
      firstSeq,
      lastSeq,
    )
    .toArray()) {
    const key = String(row.seq);
    const list = objects.get(key) ?? [];
    list.push({
      position: row.position,
      mime: row.mime,
      size: row.size,
      width: row.width,
      height: row.height,
      objectKey: row.object_key,
    });
    objects.set(key, list);
  }
  return views.map((view, index) => ({
    ...view,
    moderation: rows[index]?.moderation ?? "visible",
    attachments: view.deletedAt === null ? (objects.get(String(view.seq)) ?? []) : [],
  }));
}

/** 按 `(channelId, seq)` 读一条（不存在 → null）。消息动作的目标校验用。 */
export function findGroupMessage(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
): GroupMessageView | null {
  const [row] = storage.sql
    .exec<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM group_messages WHERE channel_id = ? AND seq = ?`,
      channelId,
      seq,
    )
    .toArray();
  return row === undefined ? null : (groupMessageViewsOf(storage, [row])[0] ?? null);
}

function channelOf(storage: ChannelStorage, channelId: string) {
  return (
    storage.sql
      .exec<
        {
          audience: ChannelAudience;
          post_policy: ChannelPostPolicy;
          slow_mode_seconds: number;
        } & SqlRow
      >(
        "SELECT audience, post_policy, slow_mode_seconds FROM group_channels WHERE channel_id = ? AND deleted_at IS NULL",
        channelId,
      )
      .toArray()[0] ?? null
  );
}

/** 服务端正文规则（与私信同口径）：去首尾空白后 1–4000 字。 */
export function normalizeGroupBody(body: unknown): string | null {
  if (typeof body !== "string") return null;
  const trimmed = body.trim();
  return trimmed.length === 0 || trimmed.length > MESSAGE_BODY_MAX_LENGTH ? null : trimmed;
}

/** 引用摘要快照：120 字（按码位切，不切坏 emoji / 代理对）。 */
export function groupReplyPreviewOf(body: string | null): string | null {
  if (body === null || isDmImageOnlyBody(body)) return null;
  return [...body].slice(0, GROUP_REPLY_PREVIEW_LENGTH).join("");
}

export interface PostGroupMessageInput {
  readonly senderId: string;
  readonly clientMessageId: unknown;
  readonly channelId: unknown;
  readonly body: unknown;
  /** 引用回复的目标序号（同频道）；省略 / null = 不引用。 */
  readonly replyToSeq?: unknown;
  /** 结构化提及（SIGLA-2293）；省略 = 没有。 */
  readonly mentions?: unknown;
  /** 币种标签（SIG-251）；省略 = 没有。 */
  readonly cashtags?: unknown;
  /** 已上传的图片票据（SIGLA-2294）；省略 = 没有。有图时正文可为空。 */
  readonly attachments?: unknown;
  /** 分享卡片（SIGLA-2295）；省略 = 不是卡片。与正文 / 图片互斥。 */
  readonly card?: DmCardInput | null;
  /** 运营人员的目录 ID（ADR-0283 §6，SIGLA-2312）：由 Worker / 扇出分片按 userId 现查后传入。 */
  readonly operatorId?: string;
  readonly now: string;
  readonly nowMs: number;
}

export type PostGroupMessageResult =
  | {
      readonly ok: true;
      readonly message: GroupMessageView;
      readonly duplicate: boolean;
      /** 消息所在频道的受众：扇出按它过滤连接。 */
      readonly audience: ChannelAudience;
    }
  | {
      readonly ok: false;
      readonly error: GroupRpcError;
      /** 还要等几秒（限速类拒绝）；其余拒绝为 undefined。 */
      readonly retryAfterSeconds?: number;
      /** 这次触发 AutoMod 自动禁言的到期时刻（epoch ms）；没触发为 undefined。 */
      readonly autoModMutedUntilMs?: number;
    };

/** 规则层耗时（毫秒）：写进壳的 Analytics Engine，不改变返回值形状。 */
export interface PostGroupMessageStats {
  ruleMs?: number;
}

export function postGroupMessage(
  storage: ChannelStorage,
  input: PostGroupMessageInput,
  stats: PostGroupMessageStats = {},
): PostGroupMessageResult {
  const { clientMessageId, channelId } = input;
  if (typeof clientMessageId !== "string" || !CLIENT_MESSAGE_ID_PATTERN.test(clientMessageId))
    return { ok: false, error: "BAD_REQUEST" };
  if (typeof channelId !== "string") return { ok: false, error: "BAD_REQUEST" };
  const replyToSeq = input.replyToSeq ?? null;
  if (replyToSeq !== null && (!Number.isSafeInteger(replyToSeq) || (replyToSeq as number) < 1))
    return { ok: false, error: "BAD_REQUEST" };
  const replySeq: number | null = replyToSeq as number | null;
  const cardInput = input.card ?? null;
  const parsedCard =
    cardInput === null ? null : parseDmCard(cardInput.kind, cardInput.ref, cardInput.payload);
  if (parsedCard !== null && !parsedCard.ok) return { ok: false, error: parsedCard.error };
  const card = parsedCard?.ok === true ? parsedCard.card : null;
  return storage.transactionSync((): PostGroupMessageResult => {
    const rulesStartedAt = performance.now();
    const profile = readGroupProfileRow(storage);
    const channel = channelOf(storage, channelId);
    if (profile === null || channel === null) return { ok: false, error: "CHANNEL_NOT_FOUND" };
    const member = groupMemberSendStateOf(storage, input.senderId, input.nowMs);
    const senderRole = member?.role ?? null;
    // 运营账号（ADR-0283 §6，SIGLA-2312）：operatorId 由 Worker / 扇出分片按 userId 现查后传入，客户端不可伪造。
    const operator = typeof input.operatorId === "string" && input.operatorId !== "";
    // 自动群 / 官方群的 `@全体` 只许运营（ADR-0282 R9）；自建群按 admin+（官方标识也算官方群）。
    const mentionAllRestricted = profile.origin !== "user" || profile.official === 1;
    const config = groupModerationConfig(storage);
    const previous = readGroupSendState(storage, input.senderId);
    const deny = (
      error: GroupRpcError,
      retryAfterSeconds: number | null = null,
      bucket: GroupRateBucketState | null = null,
    ): PostGroupMessageResult => {
      const mutedUntilMs = noteGroupSendDenied(storage, {
        userId: input.senderId,
        nowMs: input.nowMs,
        config,
        previous,
        bucket,
      });
      // AutoMod 自动收紧（ADR-0282 §2）：写治理审计 + 被禁言者通知（SIGLA-2305）；禁言到期进成员列表投影（SIGLA-2329）。
      if (mutedUntilMs !== null) {
        recordAutoModTimeout(storage, {
          userId: input.senderId,
          untilMs: mutedUntilMs,
          reasonCode: error,
          now: input.now,
        });
        projectGroupMembership(storage, input.senderId, input.nowMs);
      }
      stats.ruleMs = performance.now() - rulesStartedAt;
      return {
        ok: false,
        error,
        ...(retryAfterSeconds === null ? {} : { retryAfterSeconds }),
        ...(mutedUntilMs === null ? {} : { autoModMutedUntilMs: mutedUntilMs }),
      };
    };
    // R1 资格：成员 / 频道权限 / 归档 / 禁言 / 社交撤权 / 社区规则同意。
    const eligibility = groupPostDenialOf({
      role: senderRole,
      audience: channel.audience,
      postPolicy: channel.post_policy,
      archived: profile.archived_at !== null,
      timedOutUntilMs: member?.timedOutUntilMs ?? null,
      suspended: member?.suspended ?? false,
      termsAccepted: member?.termsAccepted ?? true,
      nowMs: input.nowMs,
    });
    if (eligibility === "TIMED_OUT")
      return deny(
        eligibility,
        member?.timedOutUntilMs == null
          ? null
          : Math.max(0, Math.trunc((member.timedOutUntilMs - input.nowMs + 999) / 1000)),
      );
    if (eligibility !== null) return deny(eligibility);
    const [existing] = storage.sql
      .exec<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM group_messages WHERE message_id = ?`,
        clientMessageId,
      )
      .toArray();
    if (existing !== undefined)
      return existing.sender_id === input.senderId && existing.channel_id === channelId
        ? {
            ok: true,
            message: groupMessageViewsOf(storage, [existing])[0]!,
            duplicate: true,
            audience: channel.audience,
          }
        : { ok: false, error: "MESSAGE_ID_CONFLICT" };
    const uploads = resolveGroupAttachmentTokens(storage, {
      senderId: input.senderId,
      channelId,
      attachments: input.attachments,
      now: input.now,
    });
    if (uploads === "INVALID_ATTACHMENT") return { ok: false, error: uploads };
    // 纯图片消息：正文为空，库里存哨兵（读模型折成 null），也就没有提及。
    const text = normalizeGroupBody(input.body);
    // 卡片与正文 / 图片互斥（与私信同口径）：一张卡片不能夹带另一句话或图。
    if (card !== null && (text !== null || uploads.length > 0))
      return { ok: false, error: "BAD_REQUEST" };
    const imageOnly =
      card === null &&
      text === null &&
      uploads.length > 0 &&
      (input.body === undefined ||
        input.body === null ||
        (typeof input.body === "string" && input.body.trim() === ""));
    if (card === null && text === null && !imageOnly) return { ok: false, error: "INVALID_BODY" };
    const body = card !== null ? null : (text ?? DM_IMAGE_ONLY_BODY);
    const normalized =
      card !== null || imageOnly
        ? ({ ok: true, mentions: [] } as const)
        : normalizeGroupMentions(text ?? "", input.mentions, senderRole ?? "member", {
            operator,
            restrictedToOperator: mentionAllRestricted,
          });
    if (!normalized.ok) return normalized;
    // 币种标签只做语法校验（SIG-251）：卡片 / 纯图片消息没有正文，也就没有标签。
    const normalizedCashtags =
      card !== null || imageOnly
        ? ({ ok: true, cashtags: [] } as const)
        : normalizeGroupCashtags(text ?? "", input.cashtags);
    if (!normalizedCashtags.ok) return normalizedCashtags;
    // R2–R11（ADR-0282 §2）：冷静期 / 令牌桶 / 慢速 / 重复 / 密钥 / 链接 / 地址 / 提及 / 屏蔽词 / 新成员媒体档。
    const bodyKey = card !== null || imageOnly || text === null ? null : groupDuplicateKeyOf(text);
    const links = card === null && text !== null ? groupLinkEntitiesOf(text) : [];
    const content =
      card !== null || text === null
        ? null
        : groupContentFactsOf(storage, { text, mentions: normalized.mentions });
    const raid = readGroupRaidState(storage, input.nowMs);
    const decision = groupSendDecisionOf({
      role: senderRole,
      audience: channel.audience,
      postPolicy: channel.post_policy,
      archived: profile.archived_at !== null,
      member:
        member === null
          ? null
          : {
              role: member.role,
              joinedAtMs: member.joinedAtMs,
              trustTier: member.trustTier,
              timedOutUntilMs: member.timedOutUntilMs,
              suspended: member.suspended,
              termsAccepted: member.termsAccepted,
            },
      slowModeSeconds: channel.slow_mode_seconds,
      channelLastSentAtMs: readGroupChannelSentAt(storage, channelId, input.senderId),
      bucket: previous.bucket,
      duplicateKey: previous.duplicateKey,
      duplicateAtMs: previous.duplicateAtMs,
      bodyKey,
      hasAttachments: uploads.length > 0,
      secretDetected: content?.secretDetected ?? false,
      content,
      operator,
      raidRestricted: groupRaidRestrictedOf({
        joinedAtMs: member?.joinedAtMs ?? null,
        raidStartedAtMs: raid.startedAtMs,
        raidUntilMs: raid.untilMs,
        nowMs: input.nowMs,
      }),
      config,
      nowMs: input.nowMs,
    });
    if (!decision.allowed)
      return deny(decision.code ?? "INTERNAL_ERROR", decision.retryAfterSeconds, decision.bucket);
    noteGroupSendAccepted(storage, {
      userId: input.senderId,
      channelId,
      nowMs: input.nowMs,
      bucket: decision.bucket,
      bodyKey,
      previous,
    });
    // 只留读得到这个频道的成员（非成员 / 读不到 staff 频道的人不进收件箱，也不高亮成可点的人）。
    const mentions = normalized.mentions.filter((entity) => {
      if (entity.kind === "all") return true;
      const reader = groupReaderOf(storage, entity.userId);
      return reader?.kind === "member" && canReadGroupChannel(reader, channel.audience);
    });
    const cashtags = normalizedCashtags.cashtags;
    // 引用目标必须在同一频道且还活着：已删的消息不能再被回复（壳给「原消息已删除」，用户换一条）。
    let replySenderId: string | null = null;
    let replyPreview: string | null = null;
    if (replySeq !== null) {
      const [target] = storage.sql
        .exec<MessageRow>(
          `SELECT ${MESSAGE_COLUMNS} FROM group_messages WHERE channel_id = ? AND seq = ?`,
          channelId,
          replySeq,
        )
        .toArray();
      if (target === undefined || target.deleted_at !== null)
        return { ok: false, error: "REPLY_NOT_FOUND" };
      // 待审消息的正文只对作者可见：别人的回复快照不能把它带出来（ADR-0282 §4，SIGLA-2305）。
      if (target.moderation === "held" && target.sender_id !== input.senderId)
        return { ok: false, error: "REPLY_NOT_FOUND" };
      replySenderId = target.sender_id;
      replyPreview = previewOfRow(target);
    }
    const { last_seq: seq } = storage.sql
      .exec<{ last_seq: number }>(
        "UPDATE group_channels SET last_seq = last_seq + 1, last_message_at = ? WHERE channel_id = ? RETURNING last_seq",
        input.now,
        channelId,
      )
      .one();
    storage.sql.exec(
      `INSERT INTO group_messages (channel_id, seq, message_id, sender_id, kind, body, created_at,
         reply_to_seq, reply_sender_id, reply_preview, mentions_json, cashtags_json, card_kind, card_ref, card_payload_json, links_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      channelId,
      seq,
      clientMessageId,
      input.senderId,
      card === null ? "text" : "card",
      body,
      input.now,
      replySeq,
      replySenderId,
      replyPreview,
      mentions.length === 0 ? null : JSON.stringify(mentions),
      cashtags.length === 0 ? null : JSON.stringify(cashtags),
      card?.kind ?? null,
      card?.ref ?? null,
      card === null ? null : JSON.stringify(card.payload),
      groupLinksJsonOf(links),
    );
    attachGroupUploads(storage, channelId, seq, uploads);
    noteGroupActivity(storage, input.now, input.nowMs);
    // @ 与回复按人进收件箱（ADR-0281 §3）：被回复者也得还在群里、读得到这个频道。
    const replyReader = replySenderId === null ? null : groupReaderOf(storage, replySenderId);
    const replyRecipient =
      replyReader?.kind === "member" && canReadGroupChannel(replyReader, channel.audience)
        ? replySenderId
        : null;
    for (const recipient of groupMentionRecipients({
      senderId: input.senderId,
      mentions,
      replyToSenderId: replyRecipient,
    }))
      enqueueGroupMention(
        storage,
        recipient.userId,
        {
          groupId: profile.group_id,
          channelId,
          seq,
          messageId: clientMessageId,
          senderId: input.senderId,
          kind: recipient.kind,
          preview: card === null ? groupReplyPreviewOf(body) : dmCardPreviewOf(card),
          at: input.now,
        },
        input.nowMs,
      );
    stats.ruleMs = performance.now() - rulesStartedAt;
    return {
      ok: true,
      duplicate: false,
      audience: channel.audience,
      message: {
        id: clientMessageId,
        channelId,
        seq,
        senderId: input.senderId,
        senderRole,
        kind: card === null ? "text" : "card",
        body: text,
        createdAt: input.now,
        editedAt: null,
        deletedAt: null,
        replyTo:
          replySeq === null
            ? null
            : {
                seq: replySeq,
                senderId: replySenderId ?? "",
                body: replyPreview,
                deleted: false,
              },
        reactions: [],
        mentions,
        cashtags,
        links,
        attachments: groupAttachmentsOf(storage, channelId, [seq]).get(seq) ?? [],
        card,
        cardKind: card?.kind ?? null,
      },
    };
  });
}

/**
 * 引用了这条消息的那些消息（原消息删后要一起刷新的视图，SIGLA-2292）：同一频道的 `reply_to_seq` 命中，
 * 带上最新的 `replyTo.deleted`。
 */
export function groupMessagesReplyingTo(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
): GroupMessageView[] {
  const rows = storage.sql
    .exec<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM group_messages WHERE channel_id = ? AND reply_to_seq = ? ORDER BY seq`,
      channelId,
      seq,
    )
    .toArray();
  return groupMessageViewsOf(storage, rows);
}

/**
 * 历史 keyset 分页（ADR-0279 §7）：`before` 之前（不含）的至多 `limit` 条，按 seq 正序；`before = null` = 最新一页。
 * 读者看不到的频道（私密群非成员 / staff 频道）与不存在同答 null。
 */
export function groupMessagesBefore(
  storage: ChannelStorage,
  input: {
    readonly userId: string | null;
    readonly channelId: string;
    readonly before: number | null;
    readonly limit: number;
  },
): GroupMessagePage | null {
  const reader = groupReaderOf(storage, input.userId);
  const channel = channelOf(storage, input.channelId);
  if (reader === null || channel === null || !canReadGroupChannel(reader, channel.audience))
    return null;
  const limit = Math.max(1, Math.min(input.limit, GROUP_HISTORY_PAGE_SIZE));
  const before = input.before ?? Number.MAX_SAFE_INTEGER;
  // 多取一条判断还有没有更早的。
  const rows = storage.sql
    .exec<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM group_messages WHERE channel_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`,
      input.channelId,
      before,
      limit + 1,
    )
    .toArray();
  return {
    messages: groupMessageViewsOf(storage, rows.slice(0, limit).reverse()).map((message) =>
      foldGroupHeldMessage(message, input.userId),
    ),
    hasOlder: rows.length > limit,
  };
}
