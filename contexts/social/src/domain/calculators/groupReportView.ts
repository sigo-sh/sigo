// 群 staff 的「本群举报」读模型（ADR-0282 §5，SIGLA-2329；SIGLA-2331 从 application 挪进 calculators）：
// 一条举报 → staff 看到的视图。纯函数，服务端读路径与单测共用。
import { isReportPriority, type ContentReport } from "../reports/contentReports";
import type { GroupReportHandledView, GroupReportView } from "../value-objects/groupProtocol";

/**
 * 群 staff 的「本群举报」视图（SIGLA-2329）：去掉举报人身份与运营内部字段，换成匿名编号、处理结论与
 * 「Sigla still reviewing」。`resolvedBy` 形如 `group:<groupId>:<userId>` = 本群 staff 结案，其余 = 运营。
 */
export function groupReportViewOf(report: ContentReport): GroupReportView {
  const {
    reporterId: _reporterId,
    resolvedBy,
    claimedBy: _claimedBy,
    claimedAt: _claimedAt,
    groupHandledStatus,
    groupHandledBy,
    groupHandledAt,
    reporterNumber,
    ...rest
  } = report;
  const opsOnly = isReportPriority(report.reason);
  const staffPrefix = `group:${report.targetGroupId ?? ""}:`;
  const handled: GroupReportHandledView | null =
    groupHandledStatus != null && groupHandledAt != null
      ? {
          status: groupHandledStatus,
          byUserId: groupHandledBy ?? null,
          bySigla: false,
          at: groupHandledAt,
        }
      : report.status !== "open" && report.resolvedAt !== null
        ? {
            status: report.status,
            byUserId:
              resolvedBy?.startsWith(staffPrefix) === true
                ? resolvedBy.slice(staffPrefix.length)
                : null,
            bySigla: resolvedBy?.startsWith(staffPrefix) !== true,
            at: report.resolvedAt,
          }
        : null;
  return {
    ...rest,
    opsOnly,
    reporterNumber: reporterNumber ?? 1,
    handled,
    siglaReviewing: opsOnly && report.status === "open",
  };
}

export function groupReportViewsOf(reports: readonly ContentReport[]): GroupReportView[] {
  return reports.map(groupReportViewOf);
}
