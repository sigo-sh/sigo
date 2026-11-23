// 统一举报用例（ADR-0282 §5 / §8，SIGLA-2306）：私信消息 / 群消息 / 用户 / 群共用一份队列。
// 群消息由群 DO 收票并经 outbox 写 D1；用户 / 群举报没有证据快照，直接在 D1 落库。
// 这里只放跨目标共用的部分：用户 / 群举报、处置、举报人结果通知与配额。
import { newUlid } from "@sigla/shared-kernel";

import { isReportPriority, type ContentReport } from "../../domain/reports/contentReports";
import { REPORT_DAILY_LIMIT, type ReportReason, type UserId } from "../../domain/social.types";
import { REPORT_DETAIL_MAX_LENGTH } from "../../domain/socialRules";
import type { DmReportNotifier } from "./dmModeration";
import { DmModerationError } from "./reportErrors";

/** 运营队列的一条：举报本体 + 优先级 / 24 小时时限 / 认领 / 同目标举报人数。 */
export interface ContentReportQueueEntry {
  readonly report: ContentReport;
  readonly priority: boolean;
  readonly deadlineAt: string;
  readonly claimedBy: string | null;
  readonly claimedAt: string | null;
  readonly reporterCount: number;
}

/** 处置目标维度的举报人数与原因分布（详情页展示）。 */
export interface ContentReportTargetStats {
  readonly reporterCount: number;
  readonly reasonCounts: Readonly<Partial<Record<ReportReason, number>>>;
}

/** 举报仓储端口：D1 适配器实现；群 DO 的 outbox 也写同一张表。 */
export interface ContentReportRepository {
  /** 同一举报人对同一目标的已有举报（跨目标类型幂等）。 */
  readonly findDmMessageReport: (
    reporterId: UserId,
    conversationId: string,
    messageId: string,
  ) => Promise<ContentReport | null>;
  readonly findUserReport: (
    reporterId: UserId,
    targetUserId: UserId,
    targetGroupId: string | null,
  ) => Promise<ContentReport | null>;
  readonly findGroupReport: (
    reporterId: UserId,
    targetGroupId: string,
  ) => Promise<ContentReport | null>;
  readonly insert: (report: ContentReport) => Promise<void>;
  readonly find: (reportId: string) => Promise<ContentReport | null>;
  /** 运营队列：open 在前，`scam` / `impersonation` / `illegal` 置顶，再按最早举报。 */
  readonly listQueue: (status: ContentReport["status"], limit: number) => Promise<ContentReport[]>;
  /** 运营队列（SIGLA-2311）：带优先级、24 小时时限、认领与同目标举报人数。 */
  readonly listQueueEntries: (
    status: ContentReport["status"],
    limit: number,
    offset?: number,
  ) => Promise<ContentReportQueueEntry[]>;
  /** 某状态的举报总条数（队列计数 / 「加载更多」用，不受分页上限截断）。 */
  readonly countQueue: (status: ContentReport["status"]) => Promise<number>;
  /** 同目标（同一消息 / 同一用户 / 同一群）的举报人数与原因分布。 */
  readonly targetStats: (report: ContentReport) => Promise<ContentReportTargetStats>;
  /** 认领 / 改认领（已关闭或已被别人认领 → 冲突）。 */
  readonly claim: (input: {
    readonly reportId: string;
    readonly operatorId: string;
    readonly now: string;
  }) => Promise<"ok" | "not_found" | "closed" | "claimed">;
  /** 放弃认领（只有认领人本人能放）。 */
  readonly releaseClaim: (reportId: string, operatorId: string) => Promise<boolean>;
  /** 停用运营人员时把他认领中的 open 举报全部放回队列（SIGLA-2347）；返回放回了几条。 */
  readonly releaseClaimsOf: (operatorId: string) => Promise<number>;
  /**
   * 某群 staff 的本群队列（群消息 + 在此群举报的用户；群举报只到运营）。
   * `open` = 未结案且 staff 未处理；`handled` = 已结案或 staff 已处理（`handledSince` 之后，设计稿「近 30 天」）；
   * 其余按 status 精确筛（旧接口）。带同目标匿名编号 `reporterNumber`。
   */
  readonly listForGroup: (
    groupId: string,
    status: ContentReport["status"] | "handled",
    limit: number,
    handledSince?: string,
  ) => Promise<ContentReport[]>;
  /** 自建群 staff 处理优先类举报：只记群内结论，不关单（SIGLA-2329）。 */
  readonly markGroupHandled: (
    reportId: string,
    status: "resolved" | "dismissed",
    handledBy: string,
    now: string,
  ) => Promise<ContentReport | null>;
  readonly resolve: (
    reportId: string,
    status: "resolved" | "dismissed",
    resolvedBy: string,
    now: string,
  ) => Promise<ContentReport | null>;
  /** 举报人自某时刻起的举报数（每天 20 次，ADR-0282 §5）。 */
  readonly countForReporterSince: (reporterId: UserId, since: string) => Promise<number>;
}

/** 举报结果通知（举报人看到「已处理 / 未发现违规」，不透露具体处置）。 */
export interface ReportResultNotifier {
  readonly notify: (report: ContentReport) => Promise<void>;
}

export interface ReportUserInput {
  readonly reporterId: UserId;
  readonly targetUserId: UserId;
  /** 在哪个群里举报的；私信 / 个人页举报 = null。 */
  readonly targetGroupId: string | null;
  readonly reason: ReportReason;
  readonly detail: string | null;
  readonly now: string;
}

export interface ReportGroupInput {
  readonly reporterId: UserId;
  readonly targetGroupId: string;
  readonly reason: ReportReason;
  readonly detail: string | null;
  readonly now: string;
}

export interface ReportWriteResult {
  readonly report: ContentReport;
  readonly duplicate: boolean;
}

function startOfUtcDay(now: string): string {
  return `${now.slice(0, 10)}T00:00:00.000Z`;
}

function validateReport(input: { readonly reason: ReportReason; readonly detail: string | null }) {
  if (input.detail !== null && input.detail.length > REPORT_DETAIL_MAX_LENGTH)
    throw new DmModerationError("INVALID_REPORT");
}

async function enforceDailyLimit(
  deps: { readonly reports: Pick<ContentReportRepository, "countForReporterSince"> },
  reporterId: UserId,
  now: string,
): Promise<void> {
  const count = await deps.reports.countForReporterSince(reporterId, startOfUtcDay(now));
  if (count >= REPORT_DAILY_LIMIT) throw new DmModerationError("REPORT_LIMIT");
}

/**
 * 举报一个用户。同一举报人对同一目标（同一群内的用户 / 全站用户）唯一，重复提交返回首次那条。
 * 举报人每天 20 次；新成员档照收（是否计入自动待审由群 DO 的收票人信任档决定）。
 */
export async function reportUser(
  deps: {
    readonly reports: Pick<
      ContentReportRepository,
      "findUserReport" | "insert" | "countForReporterSince"
    >;
    readonly notifier: DmReportNotifier;
    readonly log: (event: string, fields: Record<string, unknown>) => void;
  },
  input: ReportUserInput,
): Promise<ReportWriteResult> {
  validateReport(input);
  if (input.reporterId === input.targetUserId) throw new DmModerationError("INVALID_REPORT");
  const existing = await deps.reports.findUserReport(
    input.reporterId,
    input.targetUserId,
    input.targetGroupId,
  );
  if (existing !== null) return { report: existing, duplicate: true };
  await enforceDailyLimit(deps, input.reporterId, input.now);
  const report: ContentReport = {
    reportId: newUlid(),
    reporterId: input.reporterId,
    targetKind: "user",
    targetUserId: input.targetUserId,
    targetGroupId: input.targetGroupId,
    targetChannelId: null,
    targetMessageId: null,
    reason: input.reason,
    detail: input.detail,
    evidence: null,
    status: "open",
    createdAt: input.now,
    resolvedAt: null,
    resolvedBy: null,
  };
  await deps.reports.insert(report);
  // 并发重复：唯一索引让后写的那条落空，回读首次那条。
  const stored = await deps.reports.findUserReport(
    input.reporterId,
    input.targetUserId,
    input.targetGroupId,
  );
  if (stored !== null && stored.reportId !== report.reportId)
    return { report: stored, duplicate: true };
  try {
    await deps.notifier.notify(report);
  } catch (error) {
    deps.log("content_report_notify_failed", {
      reportId: report.reportId,
      error: error instanceof Error ? error.message : "unknown",
    });
  }
  return { report, duplicate: false };
}

/** 举报一个群（只到运营；自建群 staff 看不到群举报）。 */
export async function reportGroup(
  deps: {
    readonly reports: Pick<
      ContentReportRepository,
      "findGroupReport" | "insert" | "countForReporterSince"
    >;
    readonly notifier: DmReportNotifier;
    readonly log: (event: string, fields: Record<string, unknown>) => void;
  },
  input: ReportGroupInput,
): Promise<ReportWriteResult> {
  validateReport(input);
  const existing = await deps.reports.findGroupReport(input.reporterId, input.targetGroupId);
  if (existing !== null) return { report: existing, duplicate: true };
  await enforceDailyLimit(deps, input.reporterId, input.now);
  const report: ContentReport = {
    reportId: newUlid(),
    reporterId: input.reporterId,
    targetKind: "group",
    targetUserId: null,
    targetGroupId: input.targetGroupId,
    targetChannelId: null,
    targetMessageId: null,
    reason: input.reason,
    detail: input.detail,
    evidence: null,
    status: "open",
    createdAt: input.now,
    resolvedAt: null,
    resolvedBy: null,
  };
  await deps.reports.insert(report);
  const stored = await deps.reports.findGroupReport(input.reporterId, input.targetGroupId);
  if (stored !== null && stored.reportId !== report.reportId)
    return { report: stored, duplicate: true };
  try {
    await deps.notifier.notify(report);
  } catch (error) {
    deps.log("content_report_notify_failed", {
      reportId: report.reportId,
      error: error instanceof Error ? error.message : "unknown",
    });
  }
  return { report, duplicate: false };
}

/**
 * 处置一条举报并通知举报人。群 staff 不能关闭优先级原因（scam / impersonation / illegal）的举报：
 * 那类举报直接进运营队列，staff 的处置不关单（ADR-0282 §5）。
 */
export async function resolveContentReport(
  deps: {
    readonly reports: Pick<ContentReportRepository, "find" | "resolve" | "markGroupHandled">;
    readonly notifier: ReportResultNotifier;
    readonly log: (event: string, fields: Record<string, unknown>) => void;
  },
  reportId: string,
  status: "resolved" | "dismissed",
  resolvedBy: string,
  now: string,
  options: { readonly staffOfGroupId?: string } = {},
): Promise<ContentReport | null> {
  const existing = await deps.reports.find(reportId);
  if (existing === null) return null;
  if (options.staffOfGroupId !== undefined) {
    if (existing.targetGroupId !== options.staffOfGroupId)
      throw new DmModerationError("REPORT_NOT_FOUND");
    if (existing.targetKind === "group") throw new DmModerationError("FORBIDDEN");
    // 优先类举报：staff 的处理进 Handled、不关单，运营照常复核并结案后才通知举报人（SIGLA-2329）。
    if (isReportPriority(existing.reason)) {
      const handledBy = resolvedBy.startsWith(`group:${options.staffOfGroupId}:`)
        ? resolvedBy.slice(`group:${options.staffOfGroupId}:`.length)
        : resolvedBy;
      return deps.reports.markGroupHandled(reportId, status, handledBy, now);
    }
  }
  const report = await deps.reports.resolve(reportId, status, resolvedBy, now);
  if (report === null) return null;
  // 已处置的重复调用原样返回，不重复通知。
  if (existing.status === "open") {
    try {
      await deps.notifier.notify(report);
    } catch (error) {
      deps.log("content_report_result_notify_failed", {
        reportId: reportId,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }
  return report;
}
