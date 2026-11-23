// 统一举报 / 私信审核的拒绝码（ADR-0252 §8、ADR-0282 §5）。错误类放独立文件，避免私信用例与通用举报用例互相
// 运行时引用（type-only 不解决问题：错误类在调用路径上要实例化）。
export type ContentReportErrorCode =
  | "MESSAGE_NOT_FOUND"
  | "REPORT_NOT_FOUND"
  | "INVALID_REPORT"
  | "REPORT_LIMIT"
  | "FORBIDDEN"
  | "OPS_REVIEW_REQUIRED";

export class DmModerationError extends Error {
  readonly code: ContentReportErrorCode;

  constructor(code: ContentReportErrorCode) {
    super(code);
    this.name = "DmModerationError";
    this.code = code;
  }
}
