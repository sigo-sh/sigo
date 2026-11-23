import type { z } from "zod";

/** 把 zod issue 压成一行（只有路径与 issue code，不带值：值里可能有 token / 地址）。 */
export function summarizeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "<root>"}: ${issue.code}`)
    .join("; ");
}

/**
 * 对端回的数据不合契约（调用方按 response / output schema 宽松解析仍失败）：缺字段、类型错、枚举外的值。
 * 也用于被调方自检出参（`mountEndpoint` 严出失败 = 服务端自己的 bug，回 500）。不带原始数据。
 */
export class ContractResponseError extends Error {
  override readonly name = "ContractResponseError";
  /** 描述符身份：`GET /api/user/v1/me/sessions` / `SessionRpc.verifySession`。 */
  readonly contract: string;
  readonly issues: string;
  constructor(contract: string, issues: string) {
    super(`${contract} 的响应不合契约：${issues}`);
    this.contract = contract;
    this.issues = issues;
  }
}

/** 被调方收到的 RPC 入参不合契约（宽进也解析不了：缺必填字段、类型错）。HTTP 端点的同类错误走 400 `VALIDATION_ERROR`。 */
export class ContractInputError extends Error {
  override readonly name = "ContractInputError";
  readonly contract: string;
  readonly issues: string;
  constructor(contract: string, issues: string) {
    super(`${contract} 的入参不合契约：${issues}`);
    this.contract = contract;
    this.issues = issues;
  }
}
