// `apps/execution` 的交易审批结算端点（ADR-0320 §5 D2，SIG-88）：`POST /approvals/:approvalId/answer { approved }` → `{ approval }`。
// 批准只认手机会话（非手机 403 `PHONE_REQUIRED`、卡不动）；拒绝不限端；卡已答 / 已过期 409 `NOT_PENDING`。
import ky, { HTTPError } from "ky";

import { APPROVAL_STATUSES, type ApprovalStatus } from "@sigla/approval-protocol";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { API_BASE } from "../../contract/base";

export type ApprovalAnswerFailure =
  | "session_invalid"
  | "approval_not_pending"
  /** 批准只在手机。 */
  | "phone_required"
  | "unknown";

export class ApprovalAnswerError extends Error {
  readonly failure: ApprovalAnswerFailure;

  constructor(failure: ApprovalAnswerFailure) {
    super(`Execution approval request failed: ${failure}`);
    this.name = "ApprovalAnswerError";
    this.failure = failure;
  }
}

const TIMEOUT_MS = 30_000; // 批准即同步执行那份意图（HL `/exchange`），给足余量

const CODE_FAILURES: Readonly<Record<string, ApprovalAnswerFailure>> = {
  NOT_PENDING: "approval_not_pending",
  PHONE_REQUIRED: "phone_required",
};

export function decodeAnsweredStatus(body: unknown): ApprovalStatus {
  const approval = isRecord(body) ? body["approval"] : undefined;
  if (isRecord(approval) && isOneOf(APPROVAL_STATUSES, approval["status"]))
    return approval["status"];
  throw new ApprovalAnswerError("unknown");
}

async function failureOf(error: unknown): Promise<ApprovalAnswerError> {
  if (error instanceof ApprovalAnswerError) return error;
  if (!(error instanceof HTTPError)) return new ApprovalAnswerError("unknown");
  if (error.response.status === 401) return new ApprovalAnswerError("session_invalid");
  const body: unknown = await error.response.json().catch(() => null);
  const code = isRecord(body) && typeof body["error"] === "string" ? body["error"] : "";
  return new ApprovalAnswerError(CODE_FAILURES[code] ?? "unknown");
}

/** 答一张交易审批：回答完这一刻的状态（批准即已同步执行完）；回执另经 `approval.changed` → bot 投影 → 线程推给客户端。 */
export async function answerExecutionApproval(
  origin: string,
  accessToken: string,
  approvalId: string,
  approved: boolean,
): Promise<ApprovalStatus> {
  try {
    const response = await ky(
      `${origin}${API_BASE}/approvals/${encodeURIComponent(approvalId)}/answer`,
      {
        method: "post",
        headers: { authorization: `Bearer ${accessToken}` },
        json: { approved },
        timeout: TIMEOUT_MS,
        retry: 0,
      },
    );
    return decodeAnsweredStatus(await response.json());
  } catch (error) {
    throw await failureOf(error);
  }
}
