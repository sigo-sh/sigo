/**
 * 运营人员目录用例（ADR-0283 §3–§5 / §7，SIGLA-2310 / ADR-0369 §1）：按规范化邮箱解析调用方、运营人员管理、
 * 运营审计与个人数据访问日志。角色判定与「不能改自己 / 至少一个 active 权限管理员」不变量都在这里，
 * Worker 只负责验会话 / 令牌与把结果映射成 HTTP。
 */
import {
  normalizeOperatorEmail,
  OperatorError,
  requireOperatorRole,
  type NewOperator,
  type Operator,
  type OperatorActor,
  type OperatorChange,
  type OperatorDirectoryCard,
  type OperatorDirectoryRepository,
  type OperatorPersonaResult,
  type OpsAccessEntry,
  type OpsAccessResourceKind,
  type OpsAuditEntry,
  type OpsLogPage,
  type OpsLogQuery,
} from "../../domain/operators/operator";

export interface OperatorDirectoryDependencies {
  readonly directory: OperatorDirectoryRepository;
  readonly randomId: () => string;
  /** 本请求时刻（ISO）。 */
  readonly now: string;
}

export type OperatorResolution =
  | { readonly kind: "active"; readonly operator: Operator }
  /** 目录里没有，或已停用：一律 403，不区分给调用方。 */
  | { readonly kind: "denied" };

/** 登录标识（邮箱）验过之后按规范化邮箱查目录；只有 active 的人放行。 */
export async function resolveOperatorByEmail(
  directory: OperatorDirectoryRepository,
  email: string,
): Promise<OperatorResolution> {
  const operator = await directory.findByEmail(normalizeOperatorEmail(email));
  if (operator === null || operator.status !== "active") return { kind: "denied" };
  return { kind: "active", operator };
}

/**
 * 按绑定的运营账号反查运营人员（ADR-0283 §6，SIGLA-2312）：群内写操作与领票按 userId 现查。
 * 未绑定 / 已停用一律 null——调用方据此把这次操作降级成普通成员身份。
 */
export async function resolvePersonaOperator(
  directory: OperatorDirectoryRepository,
  userId: string,
): Promise<Operator | null> {
  const operator = await directory.findByPersonaUserId(userId);
  return operator !== null && operator.status === "active" ? operator : null;
}

export async function listOperators(
  deps: Pick<OperatorDirectoryDependencies, "directory">,
  actor: OperatorActor,
): Promise<readonly Operator[]> {
  requireOperatorRole(actor, "access_admin");
  return deps.directory.list();
}

/**
 * 目录卡片（SIGLA-2347）：审计 / 访问日志页「按人」下拉与显示名、角色，三个角色都能读；
 * 不给邮箱（那是权限管理员管目录才需要的）。
 */
export async function listOperatorCards(
  deps: Pick<OperatorDirectoryDependencies, "directory">,
  actor: OperatorActor,
): Promise<readonly OperatorDirectoryCard[]> {
  requireOperatorRole(actor, "reviewer");
  const operators = await deps.directory.list();
  return operators.map((operator) => ({
    operatorId: operator.operatorId,
    displayName: operator.displayName,
    role: operator.role,
    status: operator.status,
  }));
}

/** 登记新运营人员（邮箱即身份，ADR-0369 §1）；只有权限管理员能做。`reason` = 必填备注（ADR-0283 §7）。 */
export async function addOperator(
  deps: OperatorDirectoryDependencies,
  actor: OperatorActor,
  input: NewOperator,
  reason: string,
): Promise<Operator> {
  requireOperatorRole(actor, "access_admin");
  const operator: Operator = {
    operatorId: deps.randomId(),
    email: normalizeOperatorEmail(input.email),
    displayName: input.displayName,
    role: input.role,
    status: "active",
    personaUserId: null,
    createdBy: actor.operatorId,
    createdAt: deps.now,
    updatedAt: deps.now,
  };
  await deps.directory.create(
    operator,
    auditEntry(deps, actor, {
      action: "operator.create",
      targetKind: "operator",
      targetId: operator.operatorId,
      reason,
      detail: {
        displayName: operator.displayName,
        email: operator.email,
        role: operator.role,
        status: operator.status,
      },
    }),
  );
  return operator;
}

/**
 * 改运营人员的角色 / 状态 / 显示名。不能改自己；变更若让目标不再是 active 的权限管理员，
 * 适配器在同一条条件写里确认目录里仍有别的 active 权限管理员。
 */
export async function changeOperator(
  deps: OperatorDirectoryDependencies,
  actor: OperatorActor,
  operatorId: string,
  change: OperatorChange,
  reason: string,
): Promise<Operator> {
  requireOperatorRole(actor, "access_admin");
  if (operatorId === actor.operatorId) throw new OperatorError("OPERATOR_SELF_CHANGE");
  const before = await deps.directory.findById(operatorId);
  if (before === null) throw new OperatorError("OPERATOR_NOT_FOUND");
  const after: Operator = {
    ...before,
    role: change.role ?? before.role,
    status: change.status ?? before.status,
    displayName: change.displayName ?? before.displayName,
    updatedAt: deps.now,
  };
  const detail: Record<string, unknown> = {};
  if (after.role !== before.role) detail["role"] = { from: before.role, to: after.role };
  if (after.status !== before.status) detail["status"] = { from: before.status, to: after.status };
  if (after.displayName !== before.displayName)
    detail["displayName"] = { from: before.displayName, to: after.displayName };
  if (Object.keys(detail).length === 0) return before;
  const result = await deps.directory.update(
    operatorId,
    change,
    deps.now,
    auditEntry(deps, actor, {
      action: "operator.update",
      targetKind: "operator",
      targetId: operatorId,
      reason,
      detail,
    }),
  );
  if (result.kind === "not_found") throw new OperatorError("OPERATOR_NOT_FOUND");
  if (result.kind === "last_access_admin") throw new OperatorError("OPERATOR_LAST_ACCESS_ADMIN");
  return result.operator;
}

/**
 * 绑定运营账号（ADR-0283 §6，SIGLA-2347）：只有权限管理员能做，自己那行也可以（绑不改角色 / 状态）。
 * 一个账号至多绑一个运营人员（已被别人绑 → `OPERATOR_ACCOUNT_TAKEN`），一人至多一个（已绑 → `OPERATOR_ACCOUNT_BOUND`）。
 */
export async function bindOperatorAccount(
  deps: OperatorDirectoryDependencies,
  actor: OperatorActor,
  operatorId: string,
  userId: string,
  reason: string,
): Promise<Operator> {
  requireOperatorRole(actor, "access_admin");
  const before = await deps.directory.findById(operatorId);
  if (before === null) throw new OperatorError("OPERATOR_NOT_FOUND");
  if (before.personaUserId === userId) return before;
  if (before.personaUserId !== null) throw new OperatorError("OPERATOR_ACCOUNT_BOUND");
  const holder = await deps.directory.findByPersonaUserId(userId);
  if (holder !== null) throw new OperatorError("OPERATOR_ACCOUNT_TAKEN");
  return settlePersona(
    await deps.directory.setPersona(
      operatorId,
      null,
      userId,
      deps.now,
      auditEntry(deps, actor, {
        action: "operator.account.bind",
        targetKind: "operator",
        targetId: operatorId,
        reason,
        detail: { personaUserId: { from: null, to: userId } },
      }),
    ),
    "OPERATOR_ACCOUNT_BOUND",
  );
}

/** 解绑运营账号：该账号变回普通 Sigla 账号；它过去的群内动作仍记在这位运营人员名下。 */
export async function unbindOperatorAccount(
  deps: OperatorDirectoryDependencies,
  actor: OperatorActor,
  operatorId: string,
  reason: string,
): Promise<{ readonly operator: Operator; readonly releasedUserId: string }> {
  requireOperatorRole(actor, "access_admin");
  const before = await deps.directory.findById(operatorId);
  if (before === null) throw new OperatorError("OPERATOR_NOT_FOUND");
  const userId = before.personaUserId;
  if (userId === null) throw new OperatorError("OPERATOR_ACCOUNT_NOT_BOUND");
  const operator = settlePersona(
    await deps.directory.setPersona(
      operatorId,
      userId,
      null,
      deps.now,
      auditEntry(deps, actor, {
        action: "operator.account.unbind",
        targetKind: "operator",
        targetId: operatorId,
        reason,
        detail: { personaUserId: { from: userId, to: null } },
      }),
    ),
    "OPERATOR_ACCOUNT_NOT_BOUND",
  );
  return { operator, releasedUserId: userId };
}

function settlePersona(
  result: OperatorPersonaResult,
  conflict: "OPERATOR_ACCOUNT_BOUND" | "OPERATOR_ACCOUNT_NOT_BOUND",
): Operator {
  if (result.kind === "not_found") throw new OperatorError("OPERATOR_NOT_FOUND");
  if (result.kind === "taken") throw new OperatorError("OPERATOR_ACCOUNT_TAKEN");
  if (result.kind === "conflict") throw new OperatorError(conflict);
  return result.operator;
}

export interface OpsAuditInput {
  readonly action: string;
  readonly targetKind: string;
  readonly targetId: string;
  readonly reason: string | null;
  readonly detail?: Readonly<Record<string, unknown>>;
}

function auditEntry(
  deps: OperatorDirectoryDependencies,
  actor: OperatorActor,
  input: OpsAuditInput,
): OpsAuditEntry {
  return {
    auditId: deps.randomId(),
    operatorId: actor.operatorId,
    via: actor.via,
    action: input.action,
    targetKind: input.targetKind,
    targetId: input.targetId,
    reason: input.reason,
    detail: input.detail ?? {},
    requestId: actor.requestId,
    createdAt: deps.now,
  };
}

/** 其他用例（社交撤权、举报处置等）落 D1 `ops_audit` 的统一入口。 */
export async function recordOpsAudit(
  deps: OperatorDirectoryDependencies,
  actor: OperatorActor,
  input: OpsAuditInput,
): Promise<OpsAuditEntry> {
  const entry = auditEntry(deps, actor, input);
  await deps.directory.appendAudit(entry);
  return entry;
}

/** 打开含个人数据的材料（举报详情 / 私信内容 / 申诉）时记一条访问日志。 */
export async function recordOpsAccess(
  deps: OperatorDirectoryDependencies,
  actor: OperatorActor,
  resourceKind: OpsAccessResourceKind,
  resourceId: string,
): Promise<void> {
  const entry: OpsAccessEntry = {
    accessId: deps.randomId(),
    operatorId: actor.operatorId,
    resourceKind,
    resourceId,
    requestId: actor.requestId,
    createdAt: deps.now,
  };
  await deps.directory.appendAccess(entry);
}

/** 审计与访问日志对所有运营角色只读（ADR-0283 §7）。 */
export function searchOpsAudit(
  directory: OperatorDirectoryRepository,
  query: OpsLogQuery,
): Promise<OpsLogPage<OpsAuditEntry>> {
  return directory.queryAudit(query);
}

export function searchOpsAccessLog(
  directory: OperatorDirectoryRepository,
  query: OpsLogQuery,
): Promise<OpsLogPage<OpsAccessEntry>> {
  return directory.queryAccess(query);
}
