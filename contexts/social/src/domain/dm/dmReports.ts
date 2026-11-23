// 兼容出口：统一举报的读模型在 `domain/reports/contentReports`（SIGLA-2306）。私信举报是它的一个分支，
// 旧名字保留给已发布的 `.` / `/server` 门与既有调用方，新代码直接用 `ContentReport` / `ReportMessageEvidence`。
export {
  isReportPriority,
  parseReportEvidence as parseDmMessageEvidence,
  REPORT_CONTEXT_RADIUS as DM_REPORT_CONTEXT_RADIUS,
  type ContentReport as DmContentReport,
  type ReportEvidenceAttachment as DmReportEvidenceAttachment,
  type ReportMessageEvidence as DmMessageEvidence,
} from "../reports/contentReports";
export {
  REPORT_REASONS as DM_REPORT_REASONS,
  isReportReason as isDmReportReason,
} from "../social.types";
