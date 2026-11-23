// 统一举报的读模型（ADR-0282 §5 / §8，SIGLA-2306）：私信消息 / 群消息 / 用户 / 群共用一条 `content_reports`
// 与一套原因枚举。举报那一刻冻结证据快照（正文 / 卡片 / 附件元数据 + 图片私有副本），之后编辑、撤回或删群都不改它。
import type { ReportReason, ReportStatus, ReportTargetKind } from "../social.types";

/** 运营查看举报时展开的上下文条数（被举报消息前后各 N 条）。 */
export const REPORT_CONTEXT_RADIUS = 5;

/** 举报处置时限（ADR-0282 §5：24 小时内）。 */
export const REPORT_SLA_MS = 24 * 60 * 60 * 1000;

/**
 * 证据里的一张图片：只留元数据与**证据副本**的 R2 key，原消息撤回 / 归档后原件可能消失，
 * 证据副本独立保存（私信 `dm-evidence/<reportId>/<position>`、群 `group-evidence/<reportId>/<position>`）。
 */
export interface ReportEvidenceAttachment {
  readonly position: number;
  readonly mime: string;
  readonly size: number;
  readonly width: number | null;
  readonly height: number | null;
  /** 证据副本 key（私有桶，不出 Worker）；复制失败时为 null（仍保留元数据）。 */
  readonly evidenceKey: string | null;
}

/** 举报时的消息快照：正文 / 卡片 / 附件元数据都冻结，之后编辑或撤回都不改它。 */
export interface ReportMessageEvidence {
  readonly messageId: string;
  readonly seq: number;
  readonly senderId: string;
  readonly kind: string;
  readonly body: string | null;
  readonly cardKind: string | null;
  readonly cardRef: string | null;
  readonly cardPayloadJson: string | null;
  readonly replyToSeq: number | null;
  readonly createdAt: string;
  readonly editedAt: string | null;
  readonly attachments: readonly ReportEvidenceAttachment[];
  readonly reportedAt: string;
}

/** 运营 / 群 staff 视角的一条举报。`evidence` 只对消息举报存在。 */
export interface ContentReport {
  readonly reportId: string;
  readonly reporterId: string;
  readonly targetKind: ReportTargetKind;
  readonly targetUserId: string | null;
  readonly targetGroupId: string | null;
  readonly targetChannelId: string | null;
  readonly targetMessageId: string | null;
  readonly reason: ReportReason;
  readonly detail: string | null;
  readonly evidence: ReportMessageEvidence | null;
  readonly status: ReportStatus;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: string | null;
  /** 运营认领（SIGLA-2311）；只有运营队列需要，群 DO 写的行按 null 处理。 */
  readonly claimedBy?: string | null;
  readonly claimedAt?: string | null;
  /**
   * 自建群 staff 对优先类举报的处理（SIGLA-2329）：不关单（status 仍 open、留在运营队列），只记群内结论。
   * `groupHandledBy` = staff 的 userId。非优先类举报 staff 直接结案，不写这三列。
   */
  readonly groupHandledStatus?: "resolved" | "dismissed" | null;
  readonly groupHandledBy?: string | null;
  readonly groupHandledAt?: string | null;
  /** 同一目标下的匿名编号（1 起，按举报时刻；只有群 staff 队列查询带）。 */
  readonly reporterNumber?: number;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseAttachment(value: unknown): ReportEvidenceAttachment | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const position = numberOrNull(row["position"]);
  const mime = stringOrNull(row["mime"]);
  const size = numberOrNull(row["size"]);
  if (position === null || mime === null || size === null) return null;
  return {
    position,
    mime,
    size,
    width: numberOrNull(row["width"]),
    height: numberOrNull(row["height"]),
    evidenceKey: stringOrNull(row["evidenceKey"]),
  };
}

/** 证据 JSON 的解析只认自己写出的形状；坏行（旧副本 / 手写行）按 null 处理，不让队列接口 500。 */
export function parseReportEvidence(value: string | null): ReportMessageEvidence | null {
  if (value === null) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null) return null;
    const row = parsed as Record<string, unknown>;
    const messageId = stringOrNull(row["messageId"]);
    const seq = numberOrNull(row["seq"]);
    const senderId = stringOrNull(row["senderId"]);
    const kind = stringOrNull(row["kind"]);
    const createdAt = stringOrNull(row["createdAt"]);
    const reportedAt = stringOrNull(row["reportedAt"]);
    const attachments = row["attachments"];
    if (
      messageId === null ||
      seq === null ||
      senderId === null ||
      kind === null ||
      createdAt === null ||
      reportedAt === null ||
      !Array.isArray(attachments)
    )
      return null;
    return {
      messageId,
      seq,
      senderId,
      kind,
      body: stringOrNull(row["body"]),
      cardKind: stringOrNull(row["cardKind"]),
      cardRef: stringOrNull(row["cardRef"]),
      cardPayloadJson: stringOrNull(row["cardPayloadJson"]),
      replyToSeq: numberOrNull(row["replyToSeq"]),
      createdAt,
      editedAt: stringOrNull(row["editedAt"]),
      attachments: attachments.flatMap((attachment) => {
        const parsedAttachment = parseAttachment(attachment);
        return parsedAttachment === null ? [] : [parsedAttachment];
      }),
      reportedAt,
    };
  } catch {
    return null;
  }
}

/** 原因是否进运营优先队列（自建群 staff 的处理不关单）。 */
export function isReportPriority(reason: ReportReason): boolean {
  return reason === "scam" || reason === "impersonation" || reason === "illegal";
}
