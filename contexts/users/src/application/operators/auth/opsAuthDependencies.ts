/**
 * 运营台认证用例的依赖面（ADR-0369 §2–§8）：仓储端口 + 目录端口 + 凭据生成器 + 本请求时刻 / 请求 ID。
 * Worker 只负责注入绑定与把结果映射成 HTTP；React-free。
 */
import type {
  Operator,
  OperatorDirectoryRepository,
  OpsAuditEntry,
} from "../../../domain/operators/operator";
import type { OpsAuthRepository } from "../../../domain/operators/opsAuth";
import type { UserCredentials } from "../../ports";

export interface OpsAuthDependencies {
  readonly auth: OpsAuthRepository;
  readonly directory: OperatorDirectoryRepository;
  readonly credentials: UserCredentials;
  /** 本请求时刻（ISO）；过期判定只吃这一个值。 */
  readonly now: string;
  /** 审计关联用的请求 ID（`cf-ray` 或新 ULID）。 */
  readonly requestId: string;
}

/** 认证事件的审计行（`ops_audit` 的 `operator_id` 是被审计的人：登录者 / 被重置者）。 */
export function opsAuthAudit(
  deps: OpsAuthDependencies,
  subject: Operator,
  action: string,
  detail: Readonly<Record<string, unknown>>,
): OpsAuditEntry {
  return {
    auditId: deps.credentials.randomId(),
    operatorId: subject.operatorId,
    via: "console",
    action,
    targetKind: "operator",
    targetId: subject.operatorId,
    reason: null,
    detail,
    requestId: deps.requestId,
    createdAt: deps.now,
  };
}

/** 审计写失败不该把已经完成的登录变成 500：日志留痕，登录结果照原样。 */
export async function appendAuditBestEffort(
  deps: OpsAuthDependencies,
  operator: Operator | null,
  action: string,
  detail: Readonly<Record<string, unknown>>,
): Promise<void> {
  if (operator === null) return;
  try {
    await deps.directory.appendAudit(opsAuthAudit(deps, operator, action, detail));
  } catch (error) {
    console.warn("[ops-auth] audit write failed", action, error);
  }
}

export function nowMsOf(deps: OpsAuthDependencies): number {
  return Date.parse(deps.now);
}
