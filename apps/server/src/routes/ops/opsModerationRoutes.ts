/**
 * 私信 / 群举报的运营接口（SIGLA-2147 迁入 ADR-0283 §8，SIGLA-2310）：原 `/api/social/v1/ops/*` 搬到
 * `/api/ops/v1/*`，换成 Access + 运营人员目录鉴权。处置人 = `operatorId`，处置原因必填并写 `ops_audit`；
 * 打开举报详情（证据 + 上下文）记一条个人数据访问日志。
 */
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { newUlid } from "@sigla/shared-kernel/server";
import {
  claimReport,
  createD1ContentReportRepository,
  createD1ModerationAppealRepository,
  createD1OpsUserSocialReader,
  createD1ReportResultNotifier,
  createD1SocialSettingsRepository,
  isSocialSuspended,
  readSocialSettings,
  REPORT_CONTEXT_RADIUS,
  resolveAppeal,
  resolveContentReport,
  type ContentDisposition,
  type ContentReport,
  type DmContentReportRepository,
  type OpsReportOutcomeRow as ReportOutcome,
} from "@sigla/social/server";
import { recordOpsAccess, recordOpsAudit, requireOperatorRole } from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { dispositionRecords } from "../social/socialServer";
import { readUserBody, userIdSchema, userMethodGate } from "../users/userHttp";
import { opsActor, opsDirectory, opsNoteSchema, socialDatabase } from "./opsHttp";
import { opsNamesFor } from "./opsNames";
import { applySocialSuspension } from "./socialSuspension";

export const opsModerationRoutes = new Hono<ServerEnv>();

/** 处置原因：ADR-0283 §7 处置类动作必填（原因类别下拉随 SIGLA-2311 的举报队列页落地）。 */

function opsConversations(c: Context<ServerEnv>) {
  const conversations = c.env.SOCIAL_DIRECT_CONVERSATION;
  if (!conversations) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return conversations;
}

function reportRepository(c: Context<ServerEnv>): DmContentReportRepository {
  return createD1ContentReportRepository(socialDatabase(c));
}

/** 举报队列：默认只看 open；优先类（scam / impersonation / illegal）置顶，其余按 24 小时剩余时限。 */
opsModerationRoutes.all("/reports", userMethodGate("GET"), async (c) => {
  const { status, limit, offset } = z
    .strictObject({
      status: z.enum(["open", "resolved", "dismissed"]).default("open"),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).max(100_000).default(0),
    })
    .parse(c.req.query());
  // 队列计数不受分页上限截断：总条数另给，壳按它显示计数与「加载更多」。
  const [entries, total] = await Promise.all([
    reportRepository(c).listQueueEntries(status, limit, offset),
    reportRepository(c).countQueue(status),
  ]);
  const outcomes = await latestDispositionsOf(
    c,
    entries.map((entry) => entry.report.reportId),
  );
  const names = await opsNamesFor(c, {
    userIds: entries.flatMap((entry) => reportUserIds(entry.report)),
    groupIds: entries.map((entry) => entry.report.targetGroupId),
    operatorIds: entries.flatMap((entry) => [entry.claimedBy, entry.report.resolvedBy]),
  });
  return c.json({
    reports: entries.map((entry) => ({
      ...entry.report,
      priority: entry.priority,
      deadlineAt: entry.deadlineAt,
      claimedBy: entry.claimedBy,
      claimedAt: entry.claimedAt,
      reporterCount: entry.reporterCount,
      outcome: outcomes.get(entry.report.reportId) ?? null,
    })),
    total,
    names,
  });
});

/** 举报里出现的用户：举报人、被举报人、证据作者（私信举报的举报人就是会话另一方）。 */
function reportUserIds(report: ContentReport): (string | null)[] {
  return [
    report.reporterId,
    report.targetUserId,
    report.evidence?.senderId ?? null,
    report.groupHandledBy ?? null,
  ];
}

/** 每条举报最近一次处置（关单后的 Outcome 列、未结单的 Group staff 列都读它）。 */
function latestDispositionsOf(
  c: Context<ServerEnv>,
  reportIds: readonly string[],
): Promise<Map<string, ReportOutcome>> {
  return createD1OpsUserSocialReader(socialDatabase(c)).latestDispositionsOf(reportIds);
}

/** 认领 / 放弃认领（SIGLA-2311）：两个运营不会同时处理一条举报。 */
opsModerationRoutes.all("/reports/:reportId/claim", userMethodGate("POST", "DELETE"), async (c) => {
  const actor = opsActor(c);
  const reports = reportRepository(c);
  if (c.req.method === "DELETE") {
    const released = await reports.releaseClaim(c.req.param("reportId"), actor.operatorId);
    if (!released) return c.json({ error: "REPORT_NOT_CLAIMED" }, 409);
    return c.body(null, 204);
  }
  const error = await claimReport(reports, {
    reportId: c.req.param("reportId"),
    operatorId: actor.operatorId,
    now: opsDirectory(c).now,
  });
  if (error !== null) {
    const status = error === "REPORT_NOT_FOUND" ? 404 : 409;
    return c.json({ error }, status);
  }
  return c.json({ report: await reports.find(c.req.param("reportId")) });
});

/** 一条举报 + 被举报消息前后各 5 条 + 同目标举报人数 / 原因分布；读即记访问日志。 */
opsModerationRoutes.all("/reports/:reportId", userMethodGate("GET"), async (c) => {
  const reports = reportRepository(c);
  const report = await reports.find(c.req.param("reportId"));
  if (report === null) return c.json({ error: "REPORT_NOT_FOUND" }, 404);
  // 先留痕再给数据：访问日志写失败时不返回个人数据。
  await recordOpsAccess(opsDirectory(c), opsActor(c), "report", report.reportId);
  let context: readonly unknown[] = [];
  if (report.targetKind === "dm_message" && report.targetChannelId !== null) {
    context =
      (await opsConversations(c)
        .getByName(report.targetChannelId)
        .messageContext(report.targetMessageId ?? "", REPORT_CONTEXT_RADIUS)) ?? [];
  } else if (
    report.targetKind === "group_message" &&
    report.targetGroupId !== null &&
    report.targetChannelId !== null &&
    report.targetMessageId !== null
  ) {
    const groups = c.env.SOCIAL_GROUP;
    if (groups) {
      const seq = report.evidence?.seq ?? 0;
      context = await groups
        .getByName(report.targetGroupId)
        .messageContext(report.targetChannelId, seq, REPORT_CONTEXT_RADIUS);
    }
  }
  const stats = await reports.targetStats(report);
  const contextSenders = (context as readonly { readonly senderId?: unknown }[]).map((message) =>
    typeof message.senderId === "string" ? message.senderId : null,
  );
  const outcome = (await latestDispositionsOf(c, [report.reportId])).get(report.reportId) ?? null;
  const names = await opsNamesFor(c, {
    userIds: [...reportUserIds(report), ...contextSenders, outcome?.actorId ?? null],
    groupIds: [report.targetGroupId],
    operatorIds: [report.claimedBy ?? null, report.resolvedBy, outcome?.actorId ?? null],
  });
  return c.json({ report, context, radius: REPORT_CONTEXT_RADIUS, stats, outcome, names });
});

/**
 * 证据图片副本（SIGLA-2344，ADR-0282 §5 / ADR-0283 §7）：经 Worker 从私有 R2（`dm-evidence/` 在私信桶、
 * `group-evidence/` 在群对象桶）读出给运营台，不签公开 URL。读取同样先写一条访问日志（resource = 该举报）。
 */
opsModerationRoutes.all(
  "/reports/:reportId/evidence/:position",
  userMethodGate("GET"),
  async (c) => {
    const position = z.coerce.number().int().min(0).max(3).parse(c.req.param("position"));
    const report = await reportRepository(c).find(c.req.param("reportId"));
    const attachment = report?.evidence?.attachments.find((item) => item.position === position);
    if (report === null || attachment === undefined || attachment.evidenceKey === null)
      return c.json({ error: "EVIDENCE_NOT_FOUND" }, 404);
    const bucket = attachment.evidenceKey.startsWith("dm-evidence/")
      ? c.env.DM_MEDIA
      : attachment.evidenceKey.startsWith("group-evidence/")
        ? c.env.SOCIAL_GROUP_BUCKET
        : undefined;
    if (bucket === undefined) return c.json({ error: "EVIDENCE_NOT_FOUND" }, 404);
    await recordOpsAccess(opsDirectory(c), opsActor(c), "report", report.reportId);
    const object = await bucket.get(attachment.evidenceKey);
    if (object === null) return c.json({ error: "EVIDENCE_NOT_FOUND" }, 404);
    return new Response(object.body, {
      headers: {
        "Content-Type": attachment.mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
);

/**
 * 举报详情里的处置动作（SIGLA-2311 / SIGLA-2344）：群消息与私信消息删 / 待审 / 恢复；群成员禁言 / 移出 / 封禁；社交撤权。
 * 口径（ADR-0283 §5 §7）：
 *  * 原因类别（`reason`）+ 必填备注（`note`）；备注写进处置记录与 `ops_audit.reason`。
 *  * 没认领的单子执行时当场认领；别人认领中 → 409 REPORT_CLAIMED；已结单 → 409 REPORT_CLOSED。
 *  * 动作成功即关单（resolved），举报人收到「已处理」。
 */
const reportReasonSchema = z.enum([
  "spam",
  "harassment",
  "scam",
  "illegal",
  "impersonation",
  "other",
]);
const reportActionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.enum(["message_remove", "message_hold", "message_release"]),
    reason: reportReasonSchema,
    note: opsNoteSchema,
  }),
  z.strictObject({
    action: z.enum(["member_timeout"]),
    durationSeconds: z
      .number()
      .int()
      .min(60)
      .max(28 * 24 * 60 * 60),
    reason: reportReasonSchema,
    note: opsNoteSchema,
  }),
  z.strictObject({
    action: z.enum(["member_kick", "member_ban"]),
    reason: reportReasonSchema,
    note: opsNoteSchema,
  }),
  z.strictObject({
    action: z.literal("social_suspend"),
    /** null / 缺省 = 无期限（仅运营主管及以上）；审核员 ≤ 30 天。 */
    durationSeconds: z
      .number()
      .int()
      .min(60)
      .max(30 * 24 * 60 * 60)
      .nullish(),
    reason: reportReasonSchema,
    note: opsNoteSchema,
  }),
]);

type ReportAction = z.infer<typeof reportActionSchema>;

function isMessageAction(
  body: ReportAction,
): body is Extract<
  ReportAction,
  { action: "message_remove" | "message_hold" | "message_release" }
> {
  return (
    body.action === "message_remove" ||
    body.action === "message_hold" ||
    body.action === "message_release"
  );
}

opsModerationRoutes.all("/reports/:reportId/actions", userMethodGate("POST"), async (c) => {
  const actor = opsActor(c);
  const body = await readUserBody(c, reportActionSchema);
  const reports = reportRepository(c);
  const report = await reports.find(c.req.param("reportId"));
  if (report === null) return c.json({ error: "REPORT_NOT_FOUND" }, 404);
  if (body.action === "social_suspend" && (body.durationSeconds ?? null) === null)
    requireOperatorRole(actor, "lead");
  const claimError = await claimReport(reports, {
    reportId: report.reportId,
    operatorId: actor.operatorId,
    now: opsDirectory(c).now,
  });
  if (claimError !== null)
    return c.json({ error: claimError }, claimError === "REPORT_NOT_FOUND" ? 404 : 409);
  // 处置失败（消息已不在 / 动作不支持 / 群 DO 拒绝 / 抛错）时放掉本次请求新加的认领，别让举报卡在本人名下；
  // 处置前就是本人认领的保持原样。
  const claimedHere = report.claimedBy !== actor.operatorId;
  const releaseIfNew = async () => {
    if (claimedHere) await reports.releaseClaim(report.reportId, actor.operatorId);
  };
  let outcome: Awaited<ReturnType<typeof applyReportAction>>;
  try {
    outcome = await applyReportAction(c, report, body);
  } catch (error) {
    await releaseIfNew();
    throw error;
  }
  if ("error" in outcome) {
    await releaseIfNew();
    return c.json({ error: outcome.error }, outcome.status);
  }
  await recordOpsAudit(opsDirectory(c), actor, {
    action: `report.${body.action}`,
    targetKind: outcome.auditTarget.kind,
    targetId: outcome.auditTarget.id,
    reason: body.note,
    detail: {
      reportId: report.reportId,
      category: body.reason,
      dispositionId: outcome.disposition?.dispositionId ?? null,
    },
  });
  const closed = await closeReport(c, report.reportId, "resolved");
  return c.json({ disposition: outcome.disposition, report: closed });
});

/** 关单并通知举报人（动作 / No violation 共用）。 */
function closeReport(c: Context<ServerEnv>, reportId: string, status: "resolved" | "dismissed") {
  return resolveContentReport(
    {
      reports: reportRepository(c),
      notifier: createD1ReportResultNotifier(socialDatabase(c)),
      log: (event, fields) => console.error(JSON.stringify({ event, ...fields })),
    },
    reportId,
    status,
    opsActor(c).operatorId,
    opsDirectory(c).now,
  );
}

type ActionOutcome =
  | {
      readonly disposition: ContentDisposition | null;
      readonly auditTarget: { readonly kind: string; readonly id: string };
    }
  | { readonly error: string; readonly status: 400 | 409 };

async function applyReportAction(
  c: Context<ServerEnv>,
  report: ContentReport,
  body: ReportAction,
): Promise<ActionOutcome> {
  const actor = opsActor(c);
  const now = opsDirectory(c).now;
  const base = {
    reportId: report.reportId,
    source: "operator" as const,
    reviewScope: "ops" as const,
    actorId: actor.operatorId,
    actorRole: "operator",
    reason: body.reason,
    detail: body.note,
    now,
  };

  if (body.action === "social_suspend") {
    const targetUserId = report.targetUserId ?? report.evidence?.senderId ?? null;
    if (targetUserId === null) return { error: "ACTION_UNSUPPORTED", status: 400 };
    const until =
      body.durationSeconds === undefined || body.durationSeconds === null
        ? null
        : new Date(c.get("nowMs") + body.durationSeconds * 1000).toISOString();
    const noticeId = newUlid();
    await applySocialSuspension(c, {
      userId: targetUserId,
      suspended: true,
      reason: body.reason,
      noticeId,
      until,
    });
    const disposition = await dispositionRecords(c).record({
      ...base,
      dispositionId: noticeId,
      kind: "social_suspend",
      targetUserId,
      targetGroupId: report.targetGroupId,
      targetChannelId: null,
      targetSeq: null,
      targetMessageId: null,
      expiresAt: until,
      evidenceJson: null,
    });
    return { disposition, auditTarget: { kind: "user", id: targetUserId } };
  }

  // 私信消息（ADR-0283 §5「任何群、私信」）：会话 DO 只改审核状态，申诉成立可恢复。私信没有群级成员处置。
  if (report.targetKind === "dm_message") {
    if (
      !isMessageAction(body) ||
      report.targetChannelId === null ||
      report.targetMessageId === null
    )
      return { error: "ACTION_UNSUPPORTED", status: 400 };
    const result = await opsConversations(c)
      .getByName(report.targetChannelId)
      .moderateMessage({ messageId: report.targetMessageId, action: body.action });
    if (!result.ok) return { error: "MESSAGE_NOT_FOUND", status: 409 };
    const disposition =
      body.action === "message_release"
        ? null
        : await dispositionRecords(c).record({
            ...base,
            kind: body.action,
            targetUserId: report.evidence?.senderId ?? report.targetUserId,
            targetGroupId: null,
            targetChannelId: report.targetChannelId,
            targetSeq: report.evidence?.seq ?? null,
            targetMessageId: report.targetMessageId,
            expiresAt: null,
            evidenceJson: report.evidence === null ? null : JSON.stringify(report.evidence),
          });
    return { disposition, auditTarget: { kind: "report", id: report.reportId } };
  }

  const groupId = report.targetGroupId;
  const groups = c.env.SOCIAL_GROUP;
  if (groupId === null || groups === undefined) return { error: "ACTION_UNSUPPORTED", status: 400 };

  if (isMessageAction(body)) {
    if (report.targetChannelId === null || report.evidence === null)
      return { error: "ACTION_UNSUPPORTED", status: 400 };
    const result = await groups.getByName(groupId).moderateMessage({
      operatorId: actor.operatorId,
      channelId: report.targetChannelId,
      seq: report.evidence.seq,
      action: body.action,
      reason: body.reason,
      detail: body.note,
      now,
    });
    if (!result.ok) return { error: result.error, status: 409 };
    const disposition =
      result.notice === null
        ? null
        : await dispositionRecords(c).record({
            ...base,
            dispositionId: result.notice.noticeId,
            kind: body.action === "message_remove" ? "message_remove" : "message_hold",
            targetUserId: report.evidence.senderId,
            targetGroupId: groupId,
            targetChannelId: report.targetChannelId,
            targetSeq: report.evidence.seq,
            targetMessageId: report.targetMessageId,
            expiresAt: null,
            evidenceJson: JSON.stringify(report.evidence),
          });
    return { disposition, auditTarget: { kind: "report", id: report.reportId } };
  }

  const targetUserId = report.targetUserId ?? report.evidence?.senderId ?? null;
  if (targetUserId === null) return { error: "ACTION_UNSUPPORTED", status: 400 };
  const result = await groups.getByName(groupId).moderateMember({
    operatorId: actor.operatorId,
    targetUserId,
    action: body.action,
    reason: body.reason,
    detail: body.note,
    ...(body.action === "member_timeout" ? { durationSeconds: body.durationSeconds } : {}),
    now,
    nowMs: c.get("nowMs"),
  });
  if (!result.ok) return { error: result.error, status: 409 };
  const disposition =
    result.notice === null
      ? null
      : await dispositionRecords(c).record({
          ...base,
          dispositionId: result.notice.noticeId,
          kind: body.action,
          targetUserId,
          targetGroupId: groupId,
          targetChannelId: null,
          targetSeq: null,
          targetMessageId: null,
          expiresAt: result.notice.expiresAt,
          evidenceJson: null,
        });
  return { disposition, auditTarget: { kind: "user", id: targetUserId } };
}

/**
 * 不处置直接关单（No violation = dismissed；也接受 resolved）：同样先认领（别人认领中 → 409），备注必填。
 * 处置人 = 调用方 operatorId，举报人收到结果通知。
 */
opsModerationRoutes.all("/reports/:reportId/status", userMethodGate("POST"), async (c) => {
  const actor = opsActor(c);
  const body = await readUserBody(
    c,
    z.strictObject({ status: z.enum(["resolved", "dismissed"]), reason: opsNoteSchema }),
  );
  const directory = opsDirectory(c);
  const reportId = c.req.param("reportId");
  const claimError = await claimReport(reportRepository(c), {
    reportId,
    operatorId: actor.operatorId,
    now: directory.now,
  });
  if (claimError !== null)
    return c.json({ error: claimError }, claimError === "REPORT_NOT_FOUND" ? 404 : 409);
  const report = await closeReport(c, reportId, body.status);
  if (report === null) return c.json({ error: "REPORT_NOT_FOUND" }, 404);
  await recordOpsAudit(directory, actor, {
    action: "report.resolve",
    targetKind: "report",
    targetId: report.reportId,
    reason: body.reason,
    detail: { status: body.status },
  });
  return c.json({ report });
});

/**
 * 撤销 / 恢复某人的社交权限（SIGLA-2147 / ADR-0282 §8、ADR-0283 §5，SIGLA-2313）：
 * 写 SOCIAL_DB 设置，再把镜像推给他参与的会话 DO 与群 DO 并断线。
 *  * 带到期撤权（≤ 30 天）：三个运营角色都能做；
 *  * 无到期撤权、解除任何撤权：只给运营主管及以上（ADR-0283 §5）。
 */
const SOCIAL_SUSPENSION_MAX_DAYS = 30;
const SOCIAL_SUSPENSION_MAX_SECONDS = SOCIAL_SUSPENSION_MAX_DAYS * 24 * 60 * 60;

opsModerationRoutes.all("/users/:userId/dm-suspension", userMethodGate("PUT"), async (c) => {
  const actor = opsActor(c);
  const userId = userIdSchema.parse(c.req.param("userId"));
  const body = await readUserBody(
    c,
    z.discriminatedUnion("suspended", [
      z.strictObject({
        suspended: z.literal(true),
        reason: reportReasonSchema,
        note: opsNoteSchema,
        /** 审核员 1 / 7 / 30 天；null / 缺省 = 无期限（仅运营主管及以上）。 */
        durationSeconds: z.number().int().min(60).max(SOCIAL_SUSPENSION_MAX_SECONDS).nullish(),
      }),
      z.strictObject({ suspended: z.literal(false), note: opsNoteSchema }),
    ]),
  );
  // 解除任何撤权只给运营主管及以上；审核员只能给带到期（≤ 30 天）的撤权。
  if (!body.suspended || body.durationSeconds === undefined || body.durationSeconds === null)
    requireOperatorRole(actor, "lead");
  const nowMs = c.get("nowMs");
  const settings = await readSocialSettings(
    createD1SocialSettingsRepository(socialDatabase(c)),
    userId,
  );
  const active = isSocialSuspended(settings, nowMs);
  // 撤权中不改期限（稿：要改先解除再撤）；没撤权（含已到期）无从解除。
  if (body.suspended && active) return c.json({ error: "ALREADY_SUSPENDED" }, 409);
  if (!body.suspended && !active) return c.json({ error: "NOT_SUSPENDED" }, 409);
  const until =
    body.suspended && body.durationSeconds !== undefined && body.durationSeconds !== null
      ? new Date(nowMs + body.durationSeconds * 1000).toISOString()
      : null;
  const now = opsDirectory(c).now;
  const noticeId = body.suspended ? newUlid() : undefined;
  const result = await applySocialSuspension(c, {
    userId,
    suspended: body.suspended,
    reason: body.suspended ? body.reason : "lifted",
    until,
    ...(noticeId === undefined ? {} : { noticeId }),
  });
  let dispositionId: string | null = null;
  if (body.suspended) {
    // 直接撤权也落一条处置（SIGLA-2345）：用户能凭通知申诉，用户详情据此显示谁、为什么、到何时。
    const disposition = await dispositionRecords(c).record({
      ...(noticeId === undefined ? {} : { dispositionId: noticeId }),
      reportId: null,
      source: "operator",
      reviewScope: "ops",
      kind: "social_suspend",
      targetUserId: userId,
      targetGroupId: null,
      targetChannelId: null,
      targetSeq: null,
      targetMessageId: null,
      actorId: actor.operatorId,
      actorRole: "operator",
      reason: body.reason,
      detail: body.note,
      expiresAt: until,
      evidenceJson: null,
      now,
    });
    dispositionId = disposition.dispositionId;
  } else {
    // 解除 = 把仍生效的社交撤权处置标为已撤销（不是误判，申诉成立另走申诉通路）。
    await dispositionRecords(c).closeSocialSuspensions(userId, actor.operatorId, now);
  }
  await recordOpsAudit(opsDirectory(c), actor, {
    action: body.suspended ? "social.suspend" : "social.unsuspend",
    targetKind: "user",
    targetId: userId,
    reason: body.note,
    detail: {
      until,
      category: body.suspended ? body.reason : null,
      dispositionId,
    },
  });
  return c.json({ ...result, until, dispositionId });
});

/** 申诉队列（SIGLA-2311）：自动排除本人做过的原处置；按提交时间升序。 */
opsModerationRoutes.all("/appeals", userMethodGate("GET"), async (c) => {
  const actor = opsActor(c);
  const { status, limit, offset } = z
    .strictObject({
      status: z.enum(["open", "accepted", "rejected"]).default("open"),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).max(100_000).default(0),
    })
    .parse(c.req.query());
  const repository = createD1ModerationAppealRepository(socialDatabase(c));
  const [entries, total, hiddenCount] = await Promise.all([
    repository.listOpsAppeals(actor.operatorId, status, limit, offset),
    repository.countOpsAppeals(actor.operatorId, status),
    repository.countHiddenOpsAppeals(actor.operatorId),
  ]);
  const names = await opsNamesFor(c, {
    userIds: entries.flatMap((entry) => [entry.appeal.appellantId, entry.appeal.originalActorId]),
    groupIds: entries.map((entry) => entry.disposition.targetGroupId),
    operatorIds: entries.flatMap((entry) => [
      entry.appeal.originalActorId,
      entry.appeal.reviewerId,
    ]),
  });
  return c.json({
    appeals: entries.map((entry) => ({
      ...entry.appeal,
      disposition: entry.disposition,
      slaRemainingMs: Math.max(0, Date.parse(entry.appeal.slaDueAt) - c.get("nowMs")),
    })),
    total,
    hiddenCount,
    names,
  });
});

/** 一条申诉 + 原处置；打开即写个人数据访问日志。 */
opsModerationRoutes.all("/appeals/:appealId", userMethodGate("GET"), async (c) => {
  const repository = createD1ModerationAppealRepository(socialDatabase(c));
  const appeal = await repository.findAppeal(c.req.param("appealId"));
  if (appeal === null) return c.json({ error: "APPEAL_NOT_FOUND" }, 404);
  await recordOpsAccess(opsDirectory(c), opsActor(c), "appeal", appeal.appealId);
  const disposition = await repository.findDisposition(appeal.dispositionId);
  const names = await opsNamesFor(c, {
    userIds: [appeal.appellantId, appeal.originalActorId],
    groupIds: [disposition?.targetGroupId ?? null],
    operatorIds: [appeal.originalActorId, appeal.reviewerId],
  });
  return c.json({
    appeal,
    disposition,
    slaRemainingMs: Math.max(0, Date.parse(appeal.slaDueAt) - c.get("nowMs")),
    names,
  });
});

/** 复核申诉：成立 → 撤销原处置并给处置打误判标；运营不能复核本人的原处置。 */
opsModerationRoutes.all("/appeals/:appealId/decision", userMethodGate("POST"), async (c) => {
  const actor = opsActor(c);
  const body = await readUserBody(
    c,
    z.strictObject({
      decision: z.enum(["accepted", "rejected"]),
      reason: opsNoteSchema,
    }),
  );
  const repository = createD1ModerationAppealRepository(socialDatabase(c));
  const appeal = await repository.findAppeal(c.req.param("appealId"));
  if (appeal === null || appeal.reviewScope !== "ops")
    return c.json({ error: "APPEAL_NOT_FOUND" }, 404);
  const disposition = await repository.findDisposition(appeal.dispositionId);
  if (disposition === null) return c.json({ error: "APPEAL_NOT_FOUND" }, 404);
  const result = await resolveAppeal(
    {
      appeals: repository,
      revoke: (target) =>
        dispositionRecords(c).revoke(
          target,
          { kind: "operator", id: actor.operatorId },
          c.get("nowMs"),
        ),
    },
    {
      appealId: appeal.appealId,
      decision: body.decision,
      reviewerId: actor.operatorId,
      reason: body.reason,
      now: opsDirectory(c).now,
      disposition,
    },
  );
  if ("error" in result) {
    if (result.error === "APPEAL_NOT_FOUND") return c.json({ error: result.error }, 404);
    if (result.error === "APPEAL_REVIEWER_CONFLICT") return c.json({ error: result.error }, 409);
    return c.json({ error: result.error }, 409);
  }
  await recordOpsAudit(opsDirectory(c), actor, {
    action: `appeal.${body.decision}`,
    targetKind: "appeal",
    targetId: appeal.appealId,
    reason: body.reason,
    detail: { dispositionId: disposition.dispositionId, revoked: result.revoked },
  });
  return c.json(result);
});
