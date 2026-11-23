// 收件箱 DO 的群条目用例（ADR-0281 §3 / §4，SIGLA-2290），跑在 SocialInbox DO 的存储上：
// 收群 DO 投来的成员关系投影（按 (groupId, version) 幂等）、按频道记已读游标、置顶 / 通知级别、群事件日志。
// 已读是私有事实，只住本人收件箱；群 DO 不参与标已读（ADR-0279 §1）。
import { groupDigestPushDue, groupMentionPushDue } from "../../domain/calculators/groupInboxView";
import type { GroupRole, GroupVisibility } from "../../domain/social.types";
import {
  DM_MUTE_DURATION_MS,
  DM_PIN_LIMIT,
  type InboxRpcError,
} from "../../domain/value-objects/dmProtocol";
import {
  GROUP_INBOX_MENTION_LIMIT,
  type GroupChannelReadView,
  type GroupDigestDelivery,
  type GroupInboxEntryView,
  type GroupInboxInvitation,
  type GroupInboxMembershipUpdate,
  type GroupInboxMentionView,
  type GroupMentionDelivery,
  type GroupMentionKind,
  type GroupMuteDuration,
  type GroupNotifyLevel,
} from "../../domain/value-objects/groupInboxProtocol";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";

interface GroupEntryRow extends SqlRow {
  readonly group_id: string;
  readonly name: string;
  readonly role: GroupRole;
  readonly visibility: GroupVisibility;
  readonly joined_at: string;
  readonly archived_at: string | null;
  readonly notify: GroupNotifyLevel;
  readonly pinned_at: string | null;
  readonly last_read_at: string | null;
  readonly muted_until: string | null;
  readonly state: "active" | "invited";
  readonly invited_at: string | null;
  readonly invited_by: string | null;
  readonly invite_expires_at: string | null;
  readonly invitation_id: string | null;
  readonly invite_icon_url: string | null;
  readonly invite_member_count: number | null;
  readonly invite_inviter_name: string | null;
  readonly version: number;
  readonly rev: number;
}

interface GroupReadRow extends SqlRow {
  readonly channel_id: string;
  readonly read_seq: number;
}

/** 建行时写的列（静音、提及另有自己的写路径）。 */
const ENTRY_COLUMNS =
  "group_id, name, role, visibility, joined_at, archived_at, notify, pinned_at, last_read_at, version, rev";
const READ_COLUMNS = `${ENTRY_COLUMNS}, muted_until, state, invited_at, invited_by, invite_expires_at, invitation_id, invite_icon_url, invite_member_count, invite_inviter_name`;

/** 提及保留 30 天（ADR-0281 §3）。 */
export const GROUP_MENTION_RETENTION_MS = 30 * 86_400_000;

interface MentionRow extends SqlRow {
  readonly channel_id: string;
  readonly seq: number;
  readonly message_id: string;
  readonly sender_id: string;
  readonly kind: GroupMentionKind;
  readonly preview: string | null;
  readonly at: string;
}

function mentionViewOf(row: MentionRow): GroupInboxMentionView {
  return {
    channelId: row.channel_id,
    seq: row.seq,
    messageId: row.message_id,
    senderId: row.sender_id,
    kind: row.kind,
    preview: row.preview,
    at: row.at,
  };
}

/** 本群里还在各频道游标之后的提及（按 seq 正序，至多 `GROUP_INBOX_MENTION_LIMIT` 条）。 */
function unreadMentionsOf(storage: ChannelStorage, groupId: string): GroupInboxMentionView[] {
  return storage.sql
    .exec<MentionRow>(
      `SELECT m.channel_id, m.seq, m.message_id, m.sender_id, m.kind, m.preview, m.at
       FROM inbox_group_mentions m
       LEFT JOIN inbox_group_reads r ON r.group_id = m.group_id AND r.channel_id = m.channel_id
       WHERE m.group_id = ? AND m.seq > COALESCE(r.read_seq, 0)
       ORDER BY m.channel_id, m.seq LIMIT ?`,
      groupId,
      GROUP_INBOX_MENTION_LIMIT,
    )
    .toArray()
    .map(mentionViewOf);
}

function lastMentionAtOf(storage: ChannelStorage, groupId: string): string | null {
  return storage.sql
    .exec<{ at: string | null }>(
      "SELECT MAX(at) AS at FROM inbox_group_mentions WHERE group_id = ?",
      groupId,
    )
    .one().at;
}

export class GroupInboxActionError extends Error {
  readonly code: InboxRpcError;

  constructor(code: InboxRpcError) {
    super(code);
    this.name = "GroupInboxActionError";
    this.code = code;
  }
}

function readsOf(storage: ChannelStorage, groupId: string): GroupChannelReadView[] {
  return storage.sql
    .exec<GroupReadRow>(
      "SELECT channel_id, read_seq FROM inbox_group_reads WHERE group_id = ? ORDER BY channel_id",
      groupId,
    )
    .toArray()
    .map((row) => ({ channelId: row.channel_id, readSeq: row.read_seq }));
}

function toView(storage: ChannelStorage, row: GroupEntryRow): GroupInboxEntryView {
  return {
    groupId: row.group_id,
    name: row.name,
    role: row.role,
    visibility: row.visibility,
    joinedAt: row.joined_at,
    archivedAt: row.archived_at,
    notify: row.notify,
    pinnedAt: row.pinned_at,
    reads: readsOf(storage, row.group_id),
    lastReadAt: row.last_read_at,
    mutedUntil: row.muted_until,
    state: row.state,
    invitedAt: row.invited_at,
    invitedBy: row.invited_by,
    inviteExpiresAt: row.invite_expires_at,
    invitationId: row.invitation_id,
    inviteIconUrl: row.invite_icon_url,
    inviteMemberCount: row.invite_member_count,
    inviteInviterName: row.invite_inviter_name,
    mentions: unreadMentionsOf(storage, row.group_id),
    lastMentionAt: lastMentionAtOf(storage, row.group_id),
    version: row.version,
    rev: row.rev,
  };
}

export function readGroupEntry(
  storage: ChannelStorage,
  groupId: string,
): GroupInboxEntryView | null {
  const [row] = storage.sql
    .exec<GroupEntryRow>(
      `SELECT ${READ_COLUMNS} FROM inbox_group_entries WHERE group_id = ?`,
      groupId,
    )
    .toArray();
  return row === undefined ? null : toView(storage, row);
}

export function groupInboxEntries(storage: ChannelStorage): GroupInboxEntryView[] {
  return storage.sql
    .exec<GroupEntryRow>(`SELECT ${READ_COLUMNS} FROM inbox_group_entries ORDER BY rev`)
    .toArray()
    .map((row) => toView(storage, row));
}

/** 已加入的群与角色（群头接口先问它，不信客户端给的群列表，ADR-0281 §5）。 */
export function joinedGroupRefs(
  storage: ChannelStorage,
): { readonly groupId: string; readonly role: GroupRole }[] {
  return storage.sql
    .exec<{ group_id: string; role: GroupRole }>(
      "SELECT group_id, role FROM inbox_group_entries ORDER BY group_id",
    )
    .toArray()
    .map((row) => ({ groupId: row.group_id, role: row.role }));
}

function readLogHeadRev(storage: ChannelStorage): number {
  return storage.sql
    .exec<{ last_rev: number }>("SELECT last_rev FROM inbox_meta WHERE id = 1")
    .one().last_rev;
}

/** 推进事件日志头 + 给群条目盖新 rev + 写一条全量快照事件。须在事务内调用；`exists = false` = 删行事件。 */
function logGroupEntry(
  storage: ChannelStorage,
  groupId: string,
  nowMs: number,
  exists: boolean,
): void {
  const rev = readLogHeadRev(storage) + 1;
  storage.sql.exec("UPDATE inbox_meta SET last_rev = ? WHERE id = 1", rev);
  if (exists)
    storage.sql.exec("UPDATE inbox_group_entries SET rev = ? WHERE group_id = ?", rev, groupId);
  const entry = exists ? readGroupEntry(storage, groupId) : null;
  storage.sql.exec(
    "INSERT INTO inbox_group_log (rev, group_id, entry_json, at) VALUES (?, ?, ?, ?)",
    rev,
    groupId,
    entry === null ? null : JSON.stringify(entry),
    nowMs,
  );
}

/** 改完时盖 rev 并写事件，返回最新一版。 */
function logGroupEntryChange(
  storage: ChannelStorage,
  groupId: string,
  nowMs: number,
): GroupInboxEntryView {
  logGroupEntry(storage, groupId, nowMs, true);
  const updated = readGroupEntry(storage, groupId);
  if (updated === null) throw new Error("group inbox entry vanished after update");
  return updated;
}

/**
 * 收一份成员关系投影（ADR-0281 §3）：已存 version ≥ 来的 version → ignored（重复 / 乱序，幂等丢弃）。
 * 新加入：建行 + 按群头初始化游标（不会一进群就几千条未读）、通知级别默认 mentions、置顶保留空。
 * 已是成员：只改名 / 角色 / 归档；游标不动，新频道缺省 0。`role = null`：删行 + 记一条删行事件。
 */
export type GroupMembershipResult =
  | { readonly status: "upsert"; readonly entry: GroupInboxEntryView }
  | { readonly status: "removed"; readonly rev: number }
  | { readonly status: "ignored" };

export function applyGroupMembership(
  storage: ChannelStorage,
  update: GroupInboxMembershipUpdate,
  nowMs: number,
): GroupMembershipResult {
  return storage.transactionSync((): GroupMembershipResult => {
    const existing = readGroupEntry(storage, update.groupId);
    if (update.role === null || update.joinedAt === null) {
      if (existing === null) return { status: "ignored" };
      storage.sql.exec("DELETE FROM inbox_group_reads WHERE group_id = ?", update.groupId);
      storage.sql.exec("DELETE FROM inbox_group_mentions WHERE group_id = ?", update.groupId);
      storage.sql.exec("DELETE FROM inbox_group_digests WHERE group_id = ?", update.groupId);
      storage.sql.exec("DELETE FROM inbox_group_entries WHERE group_id = ?", update.groupId);
      logGroupEntry(storage, update.groupId, nowMs, false);
      return { status: "removed", rev: readLogHeadRev(storage) };
    }
    // 邀请行（state = invited）不算已加入：接受邀请 / 审批通过时成员关系投影总是覆盖它（SIGLA-2307）。
    if (existing !== null && existing.state !== "invited" && existing.version >= update.version)
      return { status: "ignored" };
    storage.sql.exec(
      `INSERT INTO inbox_group_entries (${ENTRY_COLUMNS})
       VALUES (?, ?, ?, ?, ?, ?, 'mentions', NULL, NULL, ?, 0)
       ON CONFLICT (group_id) DO UPDATE SET name = excluded.name, role = excluded.role,
         visibility = excluded.visibility, joined_at = excluded.joined_at,
         archived_at = excluded.archived_at, version = excluded.version,
         state = 'active', invited_at = NULL, invited_by = NULL, invite_expires_at = NULL,
         invitation_id = NULL, invite_icon_url = NULL, invite_member_count = NULL,
         invite_inviter_name = NULL`,
      update.groupId,
      update.name,
      update.role,
      update.visibility,
      update.joinedAt,
      update.archivedAt,
      update.version,
    );
    // 从邀请转成成员：通知级别回到默认 mentions（邀请行是 none）。
    if (existing?.state === "invited")
      storage.sql.exec(
        "UPDATE inbox_group_entries SET notify = 'mentions' WHERE group_id = ?",
        update.groupId,
      );
    // 加入时游标从当时 head 开始；已是成员后的新频道缺省 0（新频道的内容都算新）。
    // 从邀请转成员也按「新加入」初始化游标（邀请行本来就还没有游标）。
    for (const head of update.heads)
      storage.sql.exec(
        "INSERT OR IGNORE INTO inbox_group_reads (group_id, channel_id, read_seq) VALUES (?, ?, ?)",
        update.groupId,
        head.channelId,
        existing === null || existing.state === "invited" ? Math.max(0, head.lastSeq) : 0,
      );
    if (existing?.state === "invited")
      storage.sql.exec("DELETE FROM inbox_group_digests WHERE group_id = ?", update.groupId);
    logGroupEntry(storage, update.groupId, nowMs, true);
    const entry = readGroupEntry(storage, update.groupId);
    if (entry === null) throw new Error("group inbox entry vanished after upsert");
    return { status: "upsert", entry };
  });
}

/** `markGroupRead`：只前进（ADR-0281 §3）。同一 seq 重报不写事件（幂等）。 */
export function markGroupChannelRead(
  storage: ChannelStorage,
  input: { readonly groupId: string; readonly channelId: string; readonly seq: number },
  nowMs: number,
): GroupInboxEntryView {
  return storage.transactionSync(() => {
    const entry = readGroupEntry(storage, input.groupId);
    if (entry === null) throw new GroupInboxActionError("NOT_FOUND");
    const seq = Math.max(0, input.seq);
    const [current] = storage.sql
      .exec<GroupReadRow>(
        "SELECT read_seq FROM inbox_group_reads WHERE group_id = ? AND channel_id = ?",
        input.groupId,
        input.channelId,
      )
      .toArray();
    if (current !== undefined && current.read_seq >= seq) return entry;
    storage.sql.exec(
      `INSERT INTO inbox_group_reads (group_id, channel_id, read_seq) VALUES (?, ?, ?)
       ON CONFLICT (group_id, channel_id) DO UPDATE SET read_seq = excluded.read_seq`,
      input.groupId,
      input.channelId,
      seq,
    );
    storage.sql.exec(
      "UPDATE inbox_group_entries SET last_read_at = ? WHERE group_id = ?",
      new Date(nowMs).toISOString(),
      input.groupId,
    );
    return logGroupEntryChange(storage, input.groupId, nowMs);
  });
}

/**
 * 群置顶（ADR-0281 §2）：上限 5 对全部条目共用（私信 + 群）——私信行也数进来。
 * 重复置顶 / 取消幂等，不写事件。
 */
export function setGroupPinned(
  storage: ChannelStorage,
  input: {
    readonly groupId: string;
    readonly pinned: boolean;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupInboxEntryView {
  return storage.transactionSync(() => {
    const entry = readGroupEntry(storage, input.groupId);
    if (entry === null) throw new GroupInboxActionError("NOT_FOUND");
    if (input.pinned === (entry.pinnedAt !== null)) return entry;
    if (input.pinned) {
      const pinned = storage.sql
        .exec<{ n: number }>(
          `SELECT (SELECT COUNT(*) FROM inbox_entries WHERE pinned_at IS NOT NULL)
            + (SELECT COUNT(*) FROM inbox_group_entries WHERE pinned_at IS NOT NULL AND group_id <> ?) AS n`,
          input.groupId,
        )
        .one().n;
      if (pinned >= DM_PIN_LIMIT) throw new GroupInboxActionError("PIN_LIMIT");
    }
    storage.sql.exec(
      "UPDATE inbox_group_entries SET pinned_at = ? WHERE group_id = ?",
      input.pinned ? input.now : null,
      input.groupId,
    );
    return logGroupEntryChange(storage, input.groupId, input.nowMs);
  });
}

/** 通知级别（ADR-0281 §6）：公开群只有 mentions / none，私密群多一档 all。重复设置幂等。 */
export function setGroupNotify(
  storage: ChannelStorage,
  input: { readonly groupId: string; readonly notify: GroupNotifyLevel; readonly nowMs: number },
): GroupInboxEntryView {
  return storage.transactionSync(() => {
    const entry = readGroupEntry(storage, input.groupId);
    if (entry === null) throw new GroupInboxActionError("NOT_FOUND");
    if (!["all", "mentions", "none"].includes(input.notify))
      throw new GroupInboxActionError("BAD_REQUEST");
    if (entry.visibility === "public" && input.notify === "all")
      throw new GroupInboxActionError("BAD_REQUEST");
    if (entry.notify === input.notify) return entry;
    storage.sql.exec(
      "UPDATE inbox_group_entries SET notify = ? WHERE group_id = ?",
      input.notify,
      input.groupId,
    );
    return logGroupEntryChange(storage, input.groupId, input.nowMs);
  });
}

/** 事件日志里 since 之后的群条目（每群取最新一版）。 */
export function groupFramesSince(
  storage: ChannelStorage,
  since: number,
): {
  readonly groupId: string;
  readonly entry: GroupInboxEntryView | null;
  readonly rev: number;
}[] {
  const latest = new Map<
    string,
    { groupId: string; entry: GroupInboxEntryView | null; rev: number }
  >();
  for (const row of storage.sql
    .exec<{ rev: number; group_id: string; entry_json: string | null }>(
      "SELECT rev, group_id, entry_json FROM inbox_group_log WHERE rev > ? ORDER BY rev",
      since,
    )
    .toArray())
    latest.set(row.group_id, {
      groupId: row.group_id,
      entry: row.entry_json === null ? null : (JSON.parse(row.entry_json) as GroupInboxEntryView),
      rev: row.rev,
    });
  return [...latest.values()];
}

/**
 * 限时静音（ADR-0281 §6）：1 / 8 小时，到期前推送与角标按 none；`duration = null` = 取消。重复设置同一到期时刻幂等。
 */
export function setGroupMuted(
  storage: ChannelStorage,
  input: {
    readonly groupId: string;
    readonly duration: GroupMuteDuration | null;
    readonly nowMs: number;
  },
): GroupInboxEntryView {
  return storage.transactionSync(() => {
    const entry = readGroupEntry(storage, input.groupId);
    if (entry === null) throw new GroupInboxActionError("NOT_FOUND");
    const mutedUntil =
      input.duration === null
        ? null
        : new Date(input.nowMs + DM_MUTE_DURATION_MS[input.duration]).toISOString();
    if (mutedUntil === entry.mutedUntil) return entry;
    storage.sql.exec(
      "UPDATE inbox_group_entries SET muted_until = ? WHERE group_id = ?",
      mutedUntil,
      input.groupId,
    );
    return logGroupEntryChange(storage, input.groupId, input.nowMs);
  });
}

export type GroupMentionResult =
  | {
      readonly status: "stored";
      readonly entry: GroupInboxEntryView;
      /** 落库时就该推（级别 / 静音 / 归档 / 游标都过了）；Queue 到点再回查一次。 */
      readonly push: boolean;
    }
  | { readonly status: "ignored" };

/**
 * 收一条提及（ADR-0281 §3）：不是这个群的成员（条目已删）/ 已收过（按 (群, 消息) 幂等）→ ignored。
 * 屏蔽判定由调用方先做（屏蔽了发送者 = 根本不进这里）。顺带清掉 30 天前的旧提及。
 */
export function applyGroupMention(
  storage: ChannelStorage,
  delivery: GroupMentionDelivery,
  nowMs: number,
): GroupMentionResult {
  return storage.transactionSync((): GroupMentionResult => {
    storage.sql.exec(
      "DELETE FROM inbox_group_mentions WHERE received_at < ?",
      nowMs - GROUP_MENTION_RETENTION_MS,
    );
    if (readGroupEntry(storage, delivery.groupId) === null) return { status: "ignored" };
    const inserted = storage.sql
      .exec<{ message_id: string }>(
        `INSERT INTO inbox_group_mentions
           (group_id, message_id, channel_id, seq, sender_id, kind, preview, at, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (group_id, message_id) DO NOTHING RETURNING message_id`,
        delivery.groupId,
        delivery.messageId,
        delivery.channelId,
        delivery.seq,
        delivery.senderId,
        delivery.kind,
        delivery.preview,
        delivery.at,
        nowMs,
      )
      .toArray();
    if (inserted.length === 0) return { status: "ignored" };
    const entry = logGroupEntryChange(storage, delivery.groupId, nowMs);
    return { status: "stored", entry, push: groupMentionPushDue(entry, delivery, nowMs) };
  });
}

/** Queue 到点回查一条群推送：仍该发 → 推送内容所需（群名、发送者、预览）；读过 / 静音 / none / 归档 / 退群 → null。 */
export function groupMentionPushTarget(
  storage: ChannelStorage,
  input: { readonly groupId: string; readonly messageId: string },
  nowMs: number,
): {
  readonly groupName: string;
  readonly mention: GroupInboxMentionView;
} | null {
  const entry = readGroupEntry(storage, input.groupId);
  if (entry === null) return null;
  const [row] = storage.sql
    .exec<MentionRow>(
      `SELECT channel_id, seq, message_id, sender_id, kind, preview, at
       FROM inbox_group_mentions WHERE group_id = ? AND message_id = ?`,
      input.groupId,
      input.messageId,
    )
    .toArray();
  if (row === undefined) return null;
  const mention = mentionViewOf(row);
  if (!groupMentionPushDue(entry, mention, nowMs)) return null;
  return { groupName: entry.name, mention };
}

export type GroupInvitationResult =
  | { readonly status: "upsert"; readonly entry: GroupInboxEntryView }
  | { readonly status: "ignored" };

/**
 * 收一条群邀请（ADR-0281 §2，SIGLA-2307）：在 Requests 分区建一行「群邀请」，通知级别 none、未读恒 0。
 * 已加入的群 → 忽略；同一邀请重投按 `invitedAt` 幂等，更晚的邀请覆盖旧行。
 */
export function applyGroupInvitation(
  storage: ChannelStorage,
  invitation: GroupInboxInvitation,
  nowMs: number,
): GroupInvitationResult {
  return storage.transactionSync((): GroupInvitationResult => {
    const existing = readGroupEntry(storage, invitation.groupId);
    if (existing !== null && existing.state !== "invited") return { status: "ignored" };
    if (
      existing !== null &&
      existing.state === "invited" &&
      (existing.invitedAt ?? "") >= invitation.invitedAt
    )
      return { status: "ignored" };
    if (existing === null) {
      storage.sql.exec(
        `INSERT INTO inbox_group_entries
           (${ENTRY_COLUMNS}, state, invited_at, invited_by, invite_expires_at, invitation_id,
            invite_icon_url, invite_member_count, invite_inviter_name)
         VALUES (?, ?, 'member', ?, ?, NULL, 'none', NULL, NULL, 1, 0, 'invited', ?, ?, ?, ?, ?, ?, ?)`,
        invitation.groupId,
        invitation.name,
        invitation.visibility,
        invitation.invitedAt,
        invitation.invitedAt,
        invitation.inviterId,
        invitation.expiresAt,
        invitation.invitationId,
        invitation.iconUrl ?? null,
        invitation.memberCount ?? null,
        invitation.inviterName ?? null,
      );
    } else {
      storage.sql.exec(
        `UPDATE inbox_group_entries SET name = ?, visibility = ?, state = 'invited',
           invited_at = ?, invited_by = ?, invite_expires_at = ?, invitation_id = ?,
           invite_icon_url = ?, invite_member_count = ?, invite_inviter_name = ?,
           archived_at = NULL
         WHERE group_id = ?`,
        invitation.name,
        invitation.visibility,
        invitation.invitedAt,
        invitation.inviterId,
        invitation.expiresAt,
        invitation.invitationId,
        invitation.iconUrl ?? null,
        invitation.memberCount ?? null,
        invitation.inviterName ?? null,
        invitation.groupId,
      );
    }
    logGroupEntry(storage, invitation.groupId, nowMs, true);
    const entry = readGroupEntry(storage, invitation.groupId);
    if (entry === null) throw new Error("group invite entry vanished after upsert");
    return { status: "upsert", entry };
  });
}

/** 拒绝 / 撤回后删掉 Requests 里的邀请行（幂等）：只在还是邀请态时删，已加入的行不受影响。 */
export function removeGroupInvitation(
  storage: ChannelStorage,
  groupId: string,
  nowMs: number,
): { readonly removed: boolean; readonly rev: number | null } {
  return storage.transactionSync(() => {
    const existing = readGroupEntry(storage, groupId);
    if (existing === null || existing.state !== "invited") return { removed: false, rev: null };
    storage.sql.exec("DELETE FROM inbox_group_reads WHERE group_id = ?", groupId);
    storage.sql.exec("DELETE FROM inbox_group_mentions WHERE group_id = ?", groupId);
    storage.sql.exec("DELETE FROM inbox_group_digests WHERE group_id = ?", groupId);
    storage.sql.exec("DELETE FROM inbox_group_entries WHERE group_id = ?", groupId);
    logGroupEntry(storage, groupId, nowMs, false);
    return { removed: true, rev: readLogHeadRev(storage) };
  });
}

/** 摘要行保留期（推送回查只需到点前；留 30 天与提及同口径便于排查）。 */
const GROUP_DIGEST_RETENTION_MS = 30 * 86_400_000;

interface DigestRow extends SqlRow {
  readonly message_id: string;
  readonly channel_id: string;
  readonly seq: number;
  readonly message_count: number;
  readonly preview: string | null;
  readonly at: string;
}

function digestViewOf(row: DigestRow) {
  return {
    messageId: row.message_id,
    channelId: row.channel_id,
    seq: row.seq,
    count: row.message_count,
    preview: row.preview,
    at: row.at,
  };
}

export type GroupDigestResult =
  | {
      readonly status: "stored";
      readonly entry: GroupInboxEntryView;
      /** 落库时就该推（all 档 / 未静音 / 未归档 / 游标之后）；Queue 到点再回查一次。 */
      readonly push: boolean;
    }
  | { readonly status: "ignored" };

/**
 * 收一条私密群 `all` 摘要（ADR-0281 §6，SIGLA-2307）：只有成员收；每群只留最新一条（按 seq 防乱序覆盖）。
 * 通知级别不是 all / 限时静音 / 已归档 / 已读到这条 → 不推（仍落行供回归排查）。
 */
export function applyGroupDigest(
  storage: ChannelStorage,
  delivery: GroupDigestDelivery,
  nowMs: number,
): GroupDigestResult {
  return storage.transactionSync((): GroupDigestResult => {
    storage.sql.exec(
      "DELETE FROM inbox_group_digests WHERE received_at < ?",
      nowMs - GROUP_DIGEST_RETENTION_MS,
    );
    const entry = readGroupEntry(storage, delivery.groupId);
    if (entry === null || entry.state === "invited") return { status: "ignored" };
    storage.sql.exec(
      `INSERT INTO inbox_group_digests
         (group_id, message_id, channel_id, seq, message_count, preview, at, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (group_id) DO UPDATE SET message_id = excluded.message_id,
         channel_id = excluded.channel_id, seq = excluded.seq,
         message_count = excluded.message_count, preview = excluded.preview,
         at = excluded.at, received_at = excluded.received_at
       WHERE excluded.seq >= inbox_group_digests.seq`,
      delivery.groupId,
      delivery.messageId,
      delivery.channelId,
      delivery.seq,
      delivery.count,
      delivery.preview,
      delivery.at,
      nowMs,
    );
    const updated = readGroupEntry(storage, delivery.groupId);
    if (updated === null) return { status: "ignored" };
    return {
      status: "stored",
      entry: updated,
      push: groupDigestPushDue(updated, delivery, nowMs),
    };
  });
}

/** Queue 到点回查一条摘要：仍该发（all、未静音、未归档、游标之后）→ 群名 + 条数 + 预览；否则 null。 */
export function groupDigestPushTarget(
  storage: ChannelStorage,
  input: { readonly groupId: string; readonly messageId: string },
  nowMs: number,
): {
  readonly groupName: string;
  readonly digest: {
    readonly channelId: string;
    readonly seq: number;
    readonly count: number;
    readonly preview: string | null;
  };
} | null {
  const entry = readGroupEntry(storage, input.groupId);
  if (entry === null) return null;
  const [row] = storage.sql
    .exec<DigestRow>(
      "SELECT message_id, channel_id, seq, message_count, preview, at FROM inbox_group_digests WHERE group_id = ?",
      input.groupId,
    )
    .toArray();
  if (row === undefined || row.message_id !== input.messageId) return null;
  const digest = digestViewOf(row);
  if (!groupDigestPushDue(entry, digest, nowMs)) return null;
  return {
    groupName: entry.name,
    digest: {
      channelId: digest.channelId,
      seq: digest.seq,
      count: digest.count,
      preview: digest.preview,
    },
  };
}
