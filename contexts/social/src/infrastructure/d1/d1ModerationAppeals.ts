// SOCIAL_DB 处置与申诉适配器（ADR-0282 §5，SIGLA-2311）。
// 处置行由 Worker 在群 DO 动作成功 / 社交撤权后写入；申诉行由用户提交，复核结果由运营或群 admin 写回。
import { newUlid } from "@sigla/shared-kernel";

import type {
  AppealReviewScope,
  AppealStatus,
  ContentAppeal,
  ContentDisposition,
  DispositionKind,
  DispositionSource,
} from "../../domain/reports/dispositions";
import type { ReportReason } from "../../domain/social.types";
import type { SocialD1Session } from "./d1BlockRepository";

interface DispositionRow {
  readonly disposition_id: string;
  readonly report_id: string | null;
  readonly source: string;
  readonly review_scope: string;
  readonly kind: string;
  readonly target_user_id: string | null;
  readonly target_group_id: string | null;
  readonly target_channel_id: string | null;
  readonly target_seq: number | null;
  readonly target_message_id: string | null;
  readonly actor_id: string;
  readonly actor_role: string | null;
  readonly reason: string;
  readonly detail: string | null;
  readonly expires_at: string | null;
  readonly evidence_json: string | null;
  readonly appealable: number;
  readonly created_at: string;
  readonly revoked_at: string | null;
  readonly revoked_by: string | null;
  readonly false_positive: number;
}

interface AppealRow {
  readonly appeal_id: string;
  readonly disposition_id: string;
  readonly appellant_id: string;
  readonly review_scope: string;
  readonly group_id: string | null;
  readonly original_actor_id: string;
  readonly status: string;
  readonly message: string;
  readonly reviewer_id: string | null;
  readonly decision_reason: string | null;
  readonly created_at: string;
  readonly decided_at: string | null;
  readonly sla_due_at: string;
  readonly misjudged: number;
}

const SELECT_DISPOSITION =
  "SELECT disposition_id,report_id,source,review_scope,kind,target_user_id,target_group_id,target_channel_id,target_seq,target_message_id,actor_id,actor_role,reason,detail,expires_at,evidence_json,appealable,created_at,revoked_at,revoked_by,false_positive FROM content_dispositions";
const SELECT_APPEAL =
  "SELECT appeal_id,disposition_id,appellant_id,review_scope,group_id,original_actor_id,status,message,reviewer_id,decision_reason,created_at,decided_at,sla_due_at,misjudged FROM content_appeals";

/** JOIN 查询显式别名：两张表都有 created_at / disposition_id 等同名列，不能用 a.*, d.*。 */
const APPEAL_JOIN_SELECT = `SELECT
  a.appeal_id AS a_appeal_id, a.disposition_id AS a_disposition_id, a.appellant_id AS a_appellant_id,
  a.review_scope AS a_review_scope, a.group_id AS a_group_id, a.original_actor_id AS a_original_actor_id,
  a.status AS a_status, a.message AS a_message, a.reviewer_id AS a_reviewer_id,
  a.decision_reason AS a_decision_reason, a.created_at AS a_created_at, a.decided_at AS a_decided_at,
  a.sla_due_at AS a_sla_due_at, a.misjudged AS a_misjudged,
  d.disposition_id AS d_disposition_id, d.report_id AS d_report_id, d.source AS d_source,
  d.review_scope AS d_review_scope, d.kind AS d_kind, d.target_user_id AS d_target_user_id,
  d.target_group_id AS d_target_group_id, d.target_channel_id AS d_target_channel_id,
  d.target_seq AS d_target_seq, d.target_message_id AS d_target_message_id, d.actor_id AS d_actor_id,
  d.actor_role AS d_actor_role, d.reason AS d_reason, d.detail AS d_detail, d.expires_at AS d_expires_at,
  d.evidence_json AS d_evidence_json, d.appealable AS d_appealable, d.created_at AS d_created_at,
  d.revoked_at AS d_revoked_at, d.revoked_by AS d_revoked_by, d.false_positive AS d_false_positive
FROM content_appeals a JOIN content_dispositions d ON d.disposition_id=a.disposition_id`;

interface AppealJoinRow {
  readonly a_appeal_id: string;
  readonly a_disposition_id: string;
  readonly a_appellant_id: string;
  readonly a_review_scope: string;
  readonly a_group_id: string | null;
  readonly a_original_actor_id: string;
  readonly a_status: string;
  readonly a_message: string;
  readonly a_reviewer_id: string | null;
  readonly a_decision_reason: string | null;
  readonly a_created_at: string;
  readonly a_decided_at: string | null;
  readonly a_sla_due_at: string;
  readonly a_misjudged: number;
  readonly d_disposition_id: string;
  readonly d_report_id: string | null;
  readonly d_source: string;
  readonly d_review_scope: string;
  readonly d_kind: string;
  readonly d_target_user_id: string | null;
  readonly d_target_group_id: string | null;
  readonly d_target_channel_id: string | null;
  readonly d_target_seq: number | null;
  readonly d_target_message_id: string | null;
  readonly d_actor_id: string;
  readonly d_actor_role: string | null;
  readonly d_reason: string;
  readonly d_detail: string | null;
  readonly d_expires_at: string | null;
  readonly d_evidence_json: string | null;
  readonly d_appealable: number;
  readonly d_created_at: string;
  readonly d_revoked_at: string | null;
  readonly d_revoked_by: string | null;
  readonly d_false_positive: number;
}

function fromJoin(row: AppealJoinRow): AppealWithDisposition {
  return {
    appeal: {
      appealId: row.a_appeal_id,
      dispositionId: row.a_disposition_id,
      appellantId: row.a_appellant_id,
      reviewScope: row.a_review_scope as AppealReviewScope,
      groupId: row.a_group_id,
      originalActorId: row.a_original_actor_id,
      status: row.a_status as AppealStatus,
      message: row.a_message,
      reviewerId: row.a_reviewer_id,
      decisionReason: row.a_decision_reason,
      createdAt: row.a_created_at,
      decidedAt: row.a_decided_at,
      slaDueAt: row.a_sla_due_at,
      misjudged: row.a_misjudged === 1,
    },
    disposition: {
      dispositionId: row.d_disposition_id,
      reportId: row.d_report_id,
      source: row.d_source as DispositionSource,
      reviewScope: row.d_review_scope as AppealReviewScope,
      kind: row.d_kind as DispositionKind,
      targetUserId: row.d_target_user_id,
      targetGroupId: row.d_target_group_id,
      targetChannelId: row.d_target_channel_id,
      targetSeq: row.d_target_seq,
      targetMessageId: row.d_target_message_id,
      actorId: row.d_actor_id,
      actorRole: row.d_actor_role,
      reason: row.d_reason as ContentDisposition["reason"],
      detail: row.d_detail,
      expiresAt: row.d_expires_at,
      evidenceJson: row.d_evidence_json,
      appealable: row.d_appealable === 1,
      createdAt: row.d_created_at,
      revokedAt: row.d_revoked_at,
      revokedBy: row.d_revoked_by,
      falsePositive: row.d_false_positive === 1,
    },
  };
}

function toDisposition(row: DispositionRow): ContentDisposition {
  return {
    dispositionId: row.disposition_id,
    reportId: row.report_id,
    source: row.source as DispositionSource,
    reviewScope: row.review_scope as AppealReviewScope,
    kind: row.kind as DispositionKind,
    targetUserId: row.target_user_id,
    targetGroupId: row.target_group_id,
    targetChannelId: row.target_channel_id,
    targetSeq: row.target_seq,
    targetMessageId: row.target_message_id,
    actorId: row.actor_id,
    actorRole: row.actor_role,
    reason: row.reason as ContentDisposition["reason"],
    detail: row.detail,
    expiresAt: row.expires_at,
    evidenceJson: row.evidence_json,
    appealable: row.appealable === 1,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
    revokedBy: row.revoked_by,
    falsePositive: row.false_positive === 1,
  };
}

function toAppeal(row: AppealRow): ContentAppeal {
  return {
    appealId: row.appeal_id,
    dispositionId: row.disposition_id,
    appellantId: row.appellant_id,
    reviewScope: row.review_scope as AppealReviewScope,
    groupId: row.group_id,
    originalActorId: row.original_actor_id,
    status: row.status as AppealStatus,
    message: row.message,
    reviewerId: row.reviewer_id,
    decisionReason: row.decision_reason,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    slaDueAt: row.sla_due_at,
    misjudged: row.misjudged === 1,
  };
}

export interface AppealWithDisposition {
  readonly appeal: ContentAppeal;
  readonly disposition: ContentDisposition;
}

export interface ModerationAppealRepository {
  readonly insertDisposition: (disposition: ContentDisposition) => Promise<void>;
  readonly findDisposition: (dispositionId: string) => Promise<ContentDisposition | null>;
  readonly markDispositionRevoked: (input: {
    readonly dispositionId: string;
    readonly revokedBy: string;
    readonly falsePositive: boolean;
    readonly now: string;
  }) => Promise<void>;
  readonly insertAppeal: (appeal: ContentAppeal) => Promise<void>;
  readonly findAppeal: (appealId: string) => Promise<ContentAppeal | null>;
  readonly findAppealByDisposition: (dispositionId: string) => Promise<ContentAppeal | null>;
  /** 一批处置的申诉（处置通知带申诉状态用，SIGLA-2329）；没申诉的不出现。 */
  readonly findAppealsByDispositions: (
    dispositionIds: readonly string[],
  ) => Promise<readonly ContentAppeal[]>;
  readonly listOpsAppeals: (
    operatorId: string,
    status: AppealStatus,
    limit: number,
    offset?: number,
  ) => Promise<AppealWithDisposition[]>;
  /** 运营队列里（排除原处置人是自己的）某状态的申诉总条数（不受分页上限截断）。 */
  readonly countOpsAppeals: (operatorId: string, status: AppealStatus) => Promise<number>;
  /** 因原处置人是自己而从运营队列里排除的未结申诉条数（SIGLA-2344，页头告知）。 */
  readonly countHiddenOpsAppeals: (operatorId: string) => Promise<number>;
  readonly listGroupAppeals: (
    groupId: string,
    status: AppealStatus,
    limit: number,
  ) => Promise<AppealWithDisposition[]>;
  readonly listAppealsForUser: (userId: string, limit: number) => Promise<ContentAppeal[]>;
  readonly resolveAppeal: (input: {
    readonly appealId: string;
    readonly status: "accepted" | "rejected";
    readonly reviewerId: string;
    readonly decisionReason: string;
    readonly now: string;
  }) => Promise<ContentAppeal | null>;
  readonly notifyAppealResult: (appeal: ContentAppeal) => Promise<void>;
}

export function createD1ModerationAppealRepository(
  db: SocialD1Session,
): ModerationAppealRepository {
  return {
    async insertDisposition(disposition) {
      await db
        .prepare(
          `INSERT INTO content_dispositions
(disposition_id,report_id,source,review_scope,kind,target_user_id,target_group_id,target_channel_id,
 target_seq,target_message_id,actor_id,actor_role,reason,detail,expires_at,evidence_json,appealable,created_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          disposition.dispositionId,
          disposition.reportId,
          disposition.source,
          disposition.reviewScope,
          disposition.kind,
          disposition.targetUserId,
          disposition.targetGroupId,
          disposition.targetChannelId,
          disposition.targetSeq,
          disposition.targetMessageId,
          disposition.actorId,
          disposition.actorRole,
          disposition.reason,
          disposition.detail,
          disposition.expiresAt,
          disposition.evidenceJson,
          disposition.appealable ? 1 : 0,
          disposition.createdAt,
        )
        .run();
    },

    async findDisposition(dispositionId) {
      const row = await db
        .prepare(`${SELECT_DISPOSITION} WHERE disposition_id=?`)
        .bind(dispositionId)
        .first<DispositionRow>();
      return row === null ? null : toDisposition(row);
    },

    async markDispositionRevoked(input) {
      await db
        .prepare(
          "UPDATE content_dispositions SET revoked_at=?, revoked_by=?, false_positive=? WHERE disposition_id=?",
        )
        .bind(input.now, input.revokedBy, input.falsePositive ? 1 : 0, input.dispositionId)
        .run();
    },

    async insertAppeal(appeal) {
      await db
        .prepare(
          `INSERT INTO content_appeals
(appeal_id,disposition_id,appellant_id,review_scope,group_id,original_actor_id,status,message,created_at,sla_due_at)
VALUES (?,?,?,?,?,?,'open',?,?,?)`,
        )
        .bind(
          appeal.appealId,
          appeal.dispositionId,
          appeal.appellantId,
          appeal.reviewScope,
          appeal.groupId,
          appeal.originalActorId,
          appeal.message,
          appeal.createdAt,
          appeal.slaDueAt,
        )
        .run();
    },

    async findAppeal(appealId) {
      const row = await db
        .prepare(`${SELECT_APPEAL} WHERE appeal_id=?`)
        .bind(appealId)
        .first<AppealRow>();
      return row === null ? null : toAppeal(row);
    },

    async findAppealByDisposition(dispositionId) {
      const row = await db
        .prepare(`${SELECT_APPEAL} WHERE disposition_id=?`)
        .bind(dispositionId)
        .first<AppealRow>();
      return row === null ? null : toAppeal(row);
    },

    async findAppealsByDispositions(dispositionIds) {
      // D1 单条语句至多 100 个绑定参数：分块查。
      const appeals: ContentAppeal[] = [];
      for (let start = 0; start < dispositionIds.length; start += 90) {
        const chunk = dispositionIds.slice(start, start + 90);
        const { results } = await db
          .prepare(`${SELECT_APPEAL} WHERE disposition_id IN (${chunk.map(() => "?").join(",")})`)
          .bind(...chunk)
          .all<AppealRow>();
        appeals.push(...results.map(toAppeal));
      }
      return appeals;
    },

    async listOpsAppeals(operatorId, status, limit, offset = 0) {
      const { results } = await db
        .prepare(
          `${APPEAL_JOIN_SELECT}
           WHERE a.review_scope='ops' AND a.status=? AND (a.original_actor_id='automod' OR a.original_actor_id<>?)
           ORDER BY a.created_at ASC, a.appeal_id ASC LIMIT ? OFFSET ?`,
        )
        .bind(status, operatorId, limit, offset)
        .all<AppealJoinRow>();
      return results.map(fromJoin);
    },

    async countOpsAppeals(operatorId, status) {
      const row = await db
        .prepare(
          `SELECT COUNT(*) AS n FROM content_appeals
           WHERE review_scope='ops' AND status=? AND (original_actor_id='automod' OR original_actor_id<>?)`,
        )
        .bind(status, operatorId)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },

    async countHiddenOpsAppeals(operatorId) {
      const row = await db
        .prepare(
          `SELECT COUNT(*) AS n FROM content_appeals
           WHERE review_scope='ops' AND status='open' AND original_actor_id=?`,
        )
        .bind(operatorId)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },

    async listGroupAppeals(groupId, status, limit) {
      const { results } = await db
        .prepare(
          `${APPEAL_JOIN_SELECT}
           WHERE a.review_scope='group' AND a.group_id=? AND a.status=?
           ORDER BY a.created_at ASC LIMIT ?`,
        )
        .bind(groupId, status, limit)
        .all<AppealJoinRow>();
      return results.map(fromJoin);
    },

    async listAppealsForUser(userId, limit) {
      const { results } = await db
        .prepare(
          `${SELECT_APPEAL} WHERE appellant_id=? ORDER BY created_at DESC, appeal_id DESC LIMIT ?`,
        )
        .bind(userId, limit)
        .all<AppealRow>();
      return results.map(toAppeal);
    },

    async resolveAppeal(input) {
      const existing = await db
        .prepare("SELECT status FROM content_appeals WHERE appeal_id=?")
        .bind(input.appealId)
        .first<{ status: string }>();
      if (existing === null) return null;
      if (existing.status === "open")
        await db
          .prepare(
            "UPDATE content_appeals SET status=?, reviewer_id=?, decision_reason=?, decided_at=?, misjudged=? WHERE appeal_id=? AND status='open'",
          )
          .bind(
            input.status,
            input.reviewerId,
            input.decisionReason,
            input.now,
            input.status === "accepted" ? 1 : 0,
            input.appealId,
          )
          .run();
      const row = await db
        .prepare(`${SELECT_APPEAL} WHERE appeal_id=?`)
        .bind(input.appealId)
        .first<AppealRow>();
      return row === null ? null : toAppeal(row);
    },

    async notifyAppealResult(appeal) {
      // 系统通知通道（SIGLA-2329）：带申诉 ID 与结论，壳据此画「申诉成立 / 驳回」；不挂在群里。
      await db
        .prepare(
          `INSERT INTO social_notifications
             (user_id, notification_id, kind, group_id, subject_id, outcome, created_at)
           VALUES (?, ?, 'appeal_result', ?, ?, ?, ?)`,
        )
        .bind(
          appeal.appellantId,
          newUlid(),
          appeal.groupId,
          appeal.appealId,
          appeal.status,
          appeal.decidedAt ?? appeal.createdAt,
        )
        .run();
    },
  };
}
