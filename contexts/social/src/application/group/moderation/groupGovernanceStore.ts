// 群治理审计与被处置者通知的落库（ADR-0282 §4，SIGLA-2305）：不依赖消息读模型，发送路径（AutoMod）与处置用例共用。
// 审计存被处置消息的快照（正文、卡片、提及、链接、附件元数据；不含对象 key / 签名 URL），保留 1 年由运营流程清理。
import { newUlid } from "@sigla/shared-kernel";

import type {
  GroupModerationAction,
  GroupModerationActor,
  GroupModerationReason,
} from "../../../domain/group/groupModeration";
import type { GroupOpsFlag } from "../../../domain/group/moderation/groupOps";
import type { GroupRole } from "../../../domain/social.types";
import type {
  GroupMessageView,
  GroupNoticeView,
} from "../../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../../infrastructure/sqlite/sqlStorage";

/**
 * 运营动作改了什么（schema v24 `change_json`，SIGLA-2345）：运营台审计据此写动作名；`detail` 仍是备注。
 *  * label = 挂 / 摘哪个标识；role = 任命 / 撤销成什么角色；override = 单群覆盖哪个字段（SIGLA-2346 写）。
 */
export type GroupAuditChange =
  | { readonly kind: "label"; readonly label: GroupOpsFlag; readonly on: boolean }
  | { readonly kind: "role"; readonly role: GroupRole }
  | {
      readonly kind: "override";
      readonly field: string;
      /** 覆盖前 / 后的显示值（模板值 = null）。 */
      readonly from: string | null;
      readonly to: string | null;
    };

function parseAuditChange(json: string | null): GroupAuditChange | null {
  if (json === null) return null;
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === "object" && value !== null && "kind" in value
      ? (value as GroupAuditChange)
      : null;
  } catch {
    return null;
  }
}

export interface GroupAuditInput {
  readonly action: GroupModerationAction;
  readonly actor: GroupModerationActor;
  readonly targetUserId: string | null;
  readonly channelId: string | null;
  readonly seq: number | null;
  readonly messageId: string | null;
  readonly reason: GroupModerationReason;
  readonly detail: string | null;
  readonly expiresAt: string | null;
  readonly messageSnapshot: GroupMessageView | null;
  /** 运营动作的结构化改动（省略 = null）。 */
  readonly change?: GroupAuditChange | null;
  readonly now: string;
}

/** 审计里存的消息快照（ADR-0282 §4）：正文 / 卡片 / 提及 / 链接 / 附件元数据。 */
export function groupMessageSnapshotJson(message: GroupMessageView): string {
  return JSON.stringify({
    messageId: message.id,
    channelId: message.channelId,
    seq: message.seq,
    senderId: message.senderId,
    kind: message.kind,
    body: message.body,
    createdAt: message.createdAt,
    editedAt: message.editedAt,
    cardKind: message.cardKind,
    card: message.card,
    mentions: message.mentions,
    cashtags: message.cashtags ?? [],
    links: message.links ?? [],
    attachments: message.attachments.map((attachment) => ({
      position: attachment.position,
      mime: attachment.mime,
      size: attachment.size,
      width: attachment.width,
      height: attachment.height,
    })),
  });
}

/** 写一条治理审计（谁、对谁、做了什么、原因、期限；删 / 待审带消息快照）。 */
export function writeGroupGovernanceAudit(storage: ChannelStorage, input: GroupAuditInput): string {
  const auditId = newUlid();
  storage.sql.exec(
    `INSERT INTO group_governance_audit (audit_id, action, actor_id, actor_kind, actor_role, operator_id, via,
       target_user_id, channel_id, seq, message_id, reason, detail, expires_at, message_snapshot_json, change_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    auditId,
    input.action,
    input.actor.userId,
    input.actor.kind,
    input.actor.kind === "member" ? input.actor.role : null,
    input.actor.kind === "operator" ? input.actor.operatorId : null,
    input.actor.kind === "operator" ? input.actor.via : null,
    input.targetUserId,
    input.channelId,
    input.seq,
    input.messageId,
    input.reason,
    input.detail,
    input.expiresAt,
    input.messageSnapshot === null ? null : groupMessageSnapshotJson(input.messageSnapshot),
    input.change === undefined || input.change === null ? null : JSON.stringify(input.change),
    input.now,
  );
  return auditId;
}

/** 给被处置者写一条通知（原因类别、期限、申诉入口）。 */
export function writeGroupMemberNotice(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    /** 群外（社交撤权）生成的共享通知 ID；不给则现生成。 */
    readonly noticeId?: string;
    readonly kind: GroupNoticeView["kind"];
    readonly reason: string;
    readonly expiresAt: string | null;
    readonly appealable?: boolean;
    readonly channelId?: string | null;
    readonly seq?: number | null;
    readonly now: string;
  },
): GroupNoticeView {
  const notice: GroupNoticeView = {
    noticeId: input.noticeId ?? newUlid(),
    kind: input.kind,
    reason: input.reason,
    expiresAt: input.expiresAt,
    appealable: input.appealable ?? true,
    channelId: input.channelId ?? null,
    seq: input.seq ?? null,
    createdAt: input.now,
  };
  storage.sql.exec(
    `INSERT INTO group_member_notices (notice_id, user_id, kind, reason, expires_at, appealable, channel_id, seq, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    notice.noticeId,
    input.userId,
    notice.kind,
    notice.reason,
    notice.expiresAt,
    notice.appealable ? 1 : 0,
    notice.channelId,
    notice.seq,
    notice.createdAt,
  );
  return notice;
}

/** 某个用户在本群收到的处置通知（新 → 旧，至多 `limit` 条）。 */
export function readGroupMemberNotices(
  storage: ChannelStorage,
  userId: string,
  limit = 20,
): readonly GroupNoticeView[] {
  return storage.sql
    .exec<{
      notice_id: string;
      kind: GroupNoticeView["kind"];
      reason: string;
      expires_at: string | null;
      appealable: number;
      channel_id: string | null;
      seq: number | null;
      created_at: string;
    }>(
      `SELECT notice_id, kind, reason, expires_at, appealable, channel_id, seq, created_at
       FROM group_member_notices WHERE user_id = ? ORDER BY created_at DESC, notice_id DESC LIMIT ?`,
      userId,
      Math.max(1, Math.min(limit, 100)),
    )
    .toArray()
    .map((row) => ({
      noticeId: row.notice_id,
      kind: row.kind,
      reason: row.reason,
      expiresAt: row.expires_at,
      appealable: row.appealable === 1,
      channelId: row.channel_id,
      seq: row.seq,
      createdAt: row.created_at,
    }));
}

export interface GroupGovernanceAuditView {
  readonly auditId: string;
  readonly action: GroupModerationAction;
  readonly actorId: string;
  readonly actorKind: GroupModerationActor["kind"];
  readonly actorRole: GroupRole | null;
  /** 运营人员的目录 ID（ADR-0283 §7，SIGLA-2312）；非运营动作为 null。 */
  readonly operatorId: string | null;
  /** 运营动作经哪个面（console / persona）；非运营动作为 null。 */
  readonly via: "console" | "persona" | null;
  readonly targetUserId: string | null;
  readonly channelId: string | null;
  readonly seq: number | null;
  readonly messageId: string | null;
  readonly reason: string;
  readonly detail: string | null;
  readonly expiresAt: string | null;
  readonly messageSnapshotJson: string | null;
  /** 运营动作的结构化改动（schema v24 之前 / 非运营动作为 null）。 */
  readonly change: GroupAuditChange | null;
  readonly createdAt: string;
}

/**
 * 出群 DO 给运营台的审计行（群详情 / 审计页 / 墓碑，ADR-0283 §7）：不带被处置消息的快照——
 * 个人数据正文只在举报 / 申诉详情里看，那里每次查看都记访问日志。
 */
export type GroupOpsAuditView = Omit<GroupGovernanceAuditView, "messageSnapshotJson">;

export function withoutMessageSnapshot(
  entry: GroupGovernanceAuditView | GroupOpsAuditView,
): GroupOpsAuditView {
  if (!("messageSnapshotJson" in entry)) return entry;
  const { messageSnapshotJson: _snapshot, ...rest } = entry;
  return rest;
}

/** 群治理审计（新 → 旧）；管理面板 / 申诉复核读它。`limit` 上限 200，墓碑快照用 `GROUP_AUDIT_SNAPSHOT_MAX`。 */
export function readGroupGovernanceAudit(
  storage: ChannelStorage,
  limit = 50,
  max = 200,
): readonly GroupGovernanceAuditView[] {
  return queryGroupGovernanceAudit(storage, { limit: Math.max(1, Math.min(limit, max)) });
}

/**
 * 运营台审计页按群键并入群治理审计（SIGLA-2347）：按时间窗、按运营人员、keyset 游标（`createdAt|auditId`，
 * 与 D1 `ops_audit` 同一排序键，两个来源能按同一游标合并翻页）。
 */
export interface GroupGovernanceAuditQuery {
  /** 含。 */
  readonly since?: string | undefined;
  /** 不含。 */
  readonly until?: string | undefined;
  readonly before?: { readonly createdAt: string; readonly auditId: string } | undefined;
  readonly operatorId?: string | undefined;
  readonly limit: number;
}

export function queryGroupGovernanceAudit(
  storage: ChannelStorage,
  query: GroupGovernanceAuditQuery,
): readonly GroupGovernanceAuditView[] {
  const where: string[] = [];
  const binds: (string | number)[] = [];
  if (query.since !== undefined) {
    where.push("created_at >= ?");
    binds.push(query.since);
  }
  if (query.until !== undefined) {
    where.push("created_at < ?");
    binds.push(query.until);
  }
  if (query.operatorId !== undefined) {
    where.push("operator_id = ?");
    binds.push(query.operatorId);
  }
  if (query.before !== undefined) {
    where.push("(created_at < ? OR (created_at = ? AND audit_id < ?))");
    binds.push(query.before.createdAt, query.before.createdAt, query.before.auditId);
  }
  const clause = where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`;
  return storage.sql
    .exec<
      SqlRow & {
        audit_id: string;
        action: GroupModerationAction;
        actor_id: string;
        actor_kind: GroupModerationActor["kind"];
        actor_role: GroupRole | null;
        operator_id: string | null;
        via: "console" | "persona" | null;
        target_user_id: string | null;
        channel_id: string | null;
        seq: number | null;
        message_id: string | null;
        reason: string;
        detail: string | null;
        expires_at: string | null;
        message_snapshot_json: string | null;
        change_json: string | null;
        created_at: string;
      }
    >(
      `SELECT audit_id, action, actor_id, actor_kind, actor_role, operator_id, via, target_user_id, channel_id, seq, message_id,
         reason, detail, expires_at, message_snapshot_json, change_json, created_at
       FROM group_governance_audit ${clause} ORDER BY created_at DESC, audit_id DESC LIMIT ?`,
      ...binds,
      Math.max(1, Math.min(query.limit, GROUP_AUDIT_SNAPSHOT_MAX)),
    )
    .toArray()
    .map((row) => ({
      auditId: row.audit_id,
      action: row.action,
      actorId: row.actor_id,
      actorKind: row.actor_kind,
      actorRole: row.actor_role,
      operatorId: row.operator_id,
      via: row.via,
      targetUserId: row.target_user_id,
      channelId: row.channel_id,
      seq: row.seq,
      messageId: row.message_id,
      reason: row.reason,
      detail: row.detail,
      expiresAt: row.expires_at,
      messageSnapshotJson: row.message_snapshot_json,
      change: parseAuditChange(row.change_json),
      createdAt: row.created_at,
    }));
}

/** 墓碑快照最多带多少条群治理审计（保留 1 年；D1 单行 1 MB 上限内留余量，SIGLA-2345）。 */
export const GROUP_AUDIT_SNAPSHOT_MAX = 2000;

/**
 * AutoMod 自动禁言（ADR-0282 §2）：以系统身份写治理审计 + 给被禁言者通知。
 * 发送路径在 `noteGroupSendDenied` 落完 `timed_out_until` 后调用，返回值供群 DO 实时推送。
 */
export function recordAutoModTimeout(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly untilMs: number;
    readonly reasonCode: string;
    readonly now: string;
  },
): GroupNoticeView {
  const expiresAt = new Date(input.untilMs).toISOString();
  writeGroupGovernanceAudit(storage, {
    action: "member_timeout",
    actor: { kind: "system", userId: "automod" },
    targetUserId: input.userId,
    channelId: null,
    seq: null,
    messageId: null,
    reason: "automod",
    detail: input.reasonCode,
    expiresAt,
    messageSnapshot: null,
    now: input.now,
  });
  return writeGroupMemberNotice(storage, {
    userId: input.userId,
    kind: "timeout",
    reason: "automod",
    expiresAt,
    now: input.now,
  });
}
