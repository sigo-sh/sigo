/**
 * 运营人员目录（ADR-0283 §4 / §5，SIGLA-2310 / ADR-0369 §1）：Sigla 团队里有运营权限的人，按规范化邮箱认人。
 * 运营人员不是用户：用户是钱包证明的消费者身份，运营人员是团队成员身份；可绑一个运营账号（`personaUserId`）。
 */

/** 固定三级，包含关系：审核员 < 运营主管 < 权限管理员。刻意不与群角色（owner / admin / moderator）同名。 */
export const OPERATOR_ROLES = ["reviewer", "lead", "access_admin"] as const;
export type OperatorRole = (typeof OPERATOR_ROLES)[number];

export const OPERATOR_STATUSES = ["active", "disabled"] as const;
export type OperatorStatus = (typeof OPERATOR_STATUSES)[number];

/** 邮箱即身份（ADR-0369 §1）：trim + 小写后入库与查找，一个邮箱对应一个运营人员。 */
export function normalizeOperatorEmail(email: string): string {
  return email.trim().toLowerCase();
}

export interface Operator {
  readonly operatorId: string;
  /** 规范化邮箱（trim + 小写），目录内唯一；登录标识与对账都用它。 */
  readonly email: string;
  readonly displayName: string;
  readonly role: OperatorRole;
  readonly status: OperatorStatus;
  /** 绑定的运营账号 userId（ADR-0283 §6）；未绑为 null。 */
  readonly personaUserId: string | null;
  /** 首个权限管理员由 runbook 直写，为 null。 */
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 运营写动作的调用面：运营台（Access 会话）或运营账号（钱包会话，ADR-0283 §1）。 */
export type OperatorVia = "console" | "persona";

/** 本请求的运营调用方：鉴权后由 Worker 解析出，传给各用例做角色判定与审计。 */
export interface OperatorActor {
  readonly operatorId: string;
  readonly role: OperatorRole;
  readonly via: OperatorVia;
  /** 审计关联用的请求 ID。 */
  readonly requestId: string;
}

const ROLE_RANK: Record<OperatorRole, number> = { reviewer: 0, lead: 1, access_admin: 2 };

/** 梯子是包含关系：`role` 至少达到 `minimum` 即放行。 */
export function operatorRoleAtLeast(role: OperatorRole, minimum: OperatorRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

export type OperatorErrorCode =
  /** 角色不够。 */
  | "OPERATOR_FORBIDDEN"
  | "OPERATOR_NOT_FOUND"
  /** 邮箱已登记过（一个邮箱对应一个运营人员）。 */
  | "OPERATOR_EMAIL_TAKEN"
  /** 不能改自己的角色或状态（职责分离：权限管理员不能给自己升权）。 */
  | "OPERATOR_SELF_CHANGE"
  /** 这次变更会让目录里一个 active 的权限管理员都不剩。 */
  | "OPERATOR_LAST_ACCESS_ADMIN"
  /** 这个 Sigla 账号已是别的运营人员的运营账号（ADR-0283 §6：一个账号至多绑一个运营人员，SIGLA-2347）。 */
  | "OPERATOR_ACCOUNT_TAKEN"
  /** 目标运营人员已绑了运营账号（一人至多一个）；先解绑再绑。 */
  | "OPERATOR_ACCOUNT_BOUND"
  /** 解绑时目标运营人员没有（或已换了）运营账号：目录在弹窗打开期间被改过。 */
  | "OPERATOR_ACCOUNT_NOT_BOUND";

export class OperatorError extends Error {
  readonly code: OperatorErrorCode;
  constructor(code: OperatorErrorCode) {
    super(code);
    this.name = "OperatorError";
    this.code = code;
  }
}

export function requireOperatorRole(actor: OperatorActor, minimum: OperatorRole): void {
  if (!operatorRoleAtLeast(actor.role, minimum)) throw new OperatorError("OPERATOR_FORBIDDEN");
}

/** 运营写动作审计（ADR-0283 §7）：谁、经哪个面、动作、目标、原因、请求 ID。 */
export interface OpsAuditEntry {
  readonly auditId: string;
  readonly operatorId: string;
  readonly via: OperatorVia;
  readonly action: string;
  readonly targetKind: string;
  readonly targetId: string;
  readonly reason: string | null;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly requestId: string;
  readonly createdAt: string;
}

export type OpsAccessResourceKind = "report" | "appeal" | "dm_conversation";

/** 个人数据访问日志：只记谁、看了哪条、何时，不记内容。 */
export interface OpsAccessEntry {
  readonly accessId: string;
  readonly operatorId: string;
  readonly resourceKind: OpsAccessResourceKind;
  readonly resourceId: string;
  readonly requestId: string;
  readonly createdAt: string;
}

/**
 * 审计 / 访问日志查询：按人、按目标、按时间，按时间倒序 keyset 翻页（`before` = 上一页最后一条的 createdAt|id）。
 * `targets` 是同一个查询词解析出的候选 ID（用户名 → userId、群键 → 该键下各群 ID…），命中任一即可；
 * 审计另按请求 ID 精确匹配 `requestId`（SIGLA-2347）。
 */
export interface OpsLogQuery {
  readonly operatorId?: string | undefined;
  readonly targets?: readonly string[] | undefined;
  readonly requestId?: string | undefined;
  /** 含：`created_at >= since`（ISO）。 */
  readonly since?: string | undefined;
  /** 不含：`created_at < until`（ISO）。 */
  readonly until?: string | undefined;
  readonly before?: string | undefined;
  readonly limit: number;
}

export interface OpsLogPage<T> {
  readonly items: readonly T[];
  readonly nextBefore: string | null;
}

export interface OperatorChange {
  readonly role?: OperatorRole | undefined;
  readonly status?: OperatorStatus | undefined;
  readonly displayName?: string | undefined;
}

/** 运营人员目录卡片（审计页「按人」下拉与显示名，三个角色都能读；不含邮箱）。 */
export interface OperatorDirectoryCard {
  readonly operatorId: string;
  readonly displayName: string;
  readonly role: OperatorRole;
  readonly status: OperatorStatus;
}

export interface NewOperator {
  readonly email: string;
  readonly displayName: string;
  readonly role: OperatorRole;
}

/** 目录写操作的结果：`last_access_admin` 由适配器在同一条条件写里判定（并发两位管理员互相降级也守得住）。 */
export type OperatorUpdateResult =
  | { readonly kind: "updated"; readonly operator: Operator }
  | { readonly kind: "not_found" }
  | { readonly kind: "last_access_admin" };

/**
 * 绑定 / 解绑运营账号的结果（ADR-0283 §6，SIGLA-2347）：同一条条件写判「目标当前绑的正是 `expected`」，
 * 运营账号列唯一约束兜「这个账号已被别人绑了」。
 */
export type OperatorPersonaResult =
  | { readonly kind: "updated"; readonly operator: Operator }
  | { readonly kind: "not_found" }
  /** 目标当前绑的不是 `expected`（并发里被别人改过）。 */
  | { readonly kind: "conflict"; readonly current: string | null }
  | { readonly kind: "taken" };

export interface OperatorDirectoryRepository {
  findByEmail(email: string): Promise<Operator | null>;
  findById(operatorId: string): Promise<Operator | null>;
  /** 按绑定的运营账号反查（ADR-0283 §6，SIGLA-2312）：群内写操作按 userId 现查运营身份。 */
  findByPersonaUserId(userId: string): Promise<Operator | null>;
  list(): Promise<readonly Operator[]>;
  /** 新增运营人员并写审计，同一事务；邮箱冲突时抛 `OPERATOR_EMAIL_TAKEN`。 */
  create(operator: Operator, audit: OpsAuditEntry): Promise<void>;
  /**
   * 改运营人员并写审计，同一事务；仅当写后目录里仍有 active 的权限管理员才落笔。返回写后的行。
   */
  update(
    operatorId: string,
    change: OperatorChange,
    updatedAt: string,
    audit: OpsAuditEntry,
  ): Promise<OperatorUpdateResult>;
  /** 改绑运营账号并写审计，同一事务；仅当目标当前绑的是 `expected` 才落笔。 */
  setPersona(
    operatorId: string,
    expected: string | null,
    next: string | null,
    updatedAt: string,
    audit: OpsAuditEntry,
  ): Promise<OperatorPersonaResult>;
  appendAudit(entry: OpsAuditEntry): Promise<void>;
  appendAccess(entry: OpsAccessEntry): Promise<void>;
  queryAudit(query: OpsLogQuery): Promise<OpsLogPage<OpsAuditEntry>>;
  queryAccess(query: OpsLogQuery): Promise<OpsLogPage<OpsAccessEntry>>;
}
