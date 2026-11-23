import {
  OperatorError,
  type Operator,
  type OperatorDirectoryRepository,
  type OperatorRole,
  type OperatorStatus,
  type OperatorVia,
  type OpsAccessEntry,
  type OpsAccessResourceKind,
  type OpsAuditEntry,
  type OpsLogPage,
  type OpsLogQuery,
} from "../../../domain/operators/operator";
import { formatOpsLogCursor, parseOpsLogCursor } from "../../../domain/operators/opsLog";
import type { UserD1Session, UserSqlStatement } from "../d1.types";

interface OperatorRow {
  operator_id: string;
  email: string;
  display_name: string;
  role: OperatorRole;
  status: OperatorStatus;
  persona_user_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface AuditRow {
  audit_id: string;
  operator_id: string;
  via: OperatorVia;
  action: string;
  target_kind: string;
  target_id: string;
  reason: string | null;
  detail_json: string;
  request_id: string;
  created_at: string;
}

interface AccessRow {
  access_id: string;
  operator_id: string;
  resource_kind: OpsAccessResourceKind;
  resource_id: string;
  request_id: string;
  created_at: string;
}

const OPERATOR_COLUMNS =
  "operator_id,email,display_name,role,status,persona_user_id,created_by,created_at,updated_at";

function operatorOf(row: OperatorRow): Operator {
  return {
    operatorId: row.operator_id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    personaUserId: row.persona_user_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function auditOf(row: AuditRow): OpsAuditEntry {
  return {
    auditId: row.audit_id,
    operatorId: row.operator_id,
    via: row.via,
    action: row.action,
    targetKind: row.target_kind,
    targetId: row.target_id,
    reason: row.reason,
    detail: JSON.parse(row.detail_json) as Record<string, unknown>,
    requestId: row.request_id,
    createdAt: row.created_at,
  };
}

function accessOf(row: AccessRow): OpsAccessEntry {
  return {
    accessId: row.access_id,
    operatorId: row.operator_id,
    resourceKind: row.resource_kind,
    resourceId: row.resource_id,
    requestId: row.request_id,
    createdAt: row.created_at,
  };
}

function insertAudit(db: UserD1Session, entry: OpsAuditEntry, onlyIfChanged: boolean) {
  // onlyIfChanged：与前一条条件 UPDATE 同批，`changes()` 为 0（被不变量挡下）时审计不落笔。
  return db
    .prepare(
      `INSERT INTO ops_audit(audit_id,operator_id,via,action,target_kind,target_id,reason,detail_json,request_id,created_at)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE ?=0 OR changes()=1`,
    )
    .bind(
      entry.auditId,
      entry.operatorId,
      entry.via,
      entry.action,
      entry.targetKind,
      entry.targetId,
      entry.reason,
      JSON.stringify(entry.detail),
      entry.requestId,
      entry.createdAt,
      onlyIfChanged ? 1 : 0,
    );
}

function logPage<Row, Item>(
  rows: readonly Row[],
  limit: number,
  toItem: (row: Row) => Item,
  cursor: (item: Item) => string,
): OpsLogPage<Item> {
  const items = rows.slice(0, limit).map(toItem);
  const last = items.at(-1);
  return { items, nextBefore: rows.length > limit && last !== undefined ? cursor(last) : null };
}

function logQuery(
  db: UserD1Session,
  table: "ops_audit" | "ops_access_log",
  idColumn: string,
  targetColumn: string,
  query: OpsLogQuery,
): UserSqlStatement {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (query.operatorId !== undefined) {
    where.push("operator_id=?");
    binds.push(query.operatorId);
  }
  // 候选目标走 json_each：一条语句只占一个绑定参数（D1 单条上限 100）。
  const targets = query.targets ?? [];
  if (targets.length > 0 || query.requestId !== undefined) {
    const match: string[] = [];
    if (targets.length > 0) {
      match.push(`${targetColumn} IN (SELECT value FROM json_each(?))`);
      binds.push(JSON.stringify(targets));
    }
    if (query.requestId !== undefined) {
      match.push("request_id=?");
      binds.push(query.requestId);
    }
    where.push(`(${match.join(" OR ")})`);
  }
  if (query.since !== undefined) {
    where.push("created_at>=?");
    binds.push(query.since);
  }
  if (query.until !== undefined) {
    where.push("created_at<?");
    binds.push(query.until);
  }
  const cursor = parseOpsLogCursor(query.before);
  if (cursor !== null) {
    where.push(`(created_at<? OR (created_at=? AND ${idColumn}<?))`);
    binds.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const clause = where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`;
  return db
    .prepare(`SELECT * FROM ${table} ${clause} ORDER BY created_at DESC, ${idColumn} DESC LIMIT ?`)
    .bind(...binds, query.limit + 1);
}

export function createD1OperatorDirectory(db: UserD1Session): OperatorDirectoryRepository {
  const findById = async (operatorId: string): Promise<Operator | null> => {
    const row = await db
      .prepare(`SELECT ${OPERATOR_COLUMNS} FROM operators WHERE operator_id=?`)
      .bind(operatorId)
      .first<OperatorRow>();
    return row === null ? null : operatorOf(row);
  };
  return {
    async findByEmail(email) {
      const row = await db
        .prepare(`SELECT ${OPERATOR_COLUMNS} FROM operators WHERE email=?`)
        .bind(email)
        .first<OperatorRow>();
      return row === null ? null : operatorOf(row);
    },
    findById,
    async findByPersonaUserId(userId) {
      const row = await db
        .prepare(`SELECT ${OPERATOR_COLUMNS} FROM operators WHERE persona_user_id=?`)
        .bind(userId)
        .first<OperatorRow>();
      return row === null ? null : operatorOf(row);
    },
    async list() {
      const rows = await db
        .prepare(`SELECT ${OPERATOR_COLUMNS} FROM operators ORDER BY status, created_at`)
        .all<OperatorRow>();
      return rows.results.map(operatorOf);
    },
    async create(operator, audit) {
      try {
        await db.batch([
          db
            .prepare(`INSERT INTO operators(${OPERATOR_COLUMNS}) VALUES (?,?,?,?,?,?,?,?,?)`)
            .bind(
              operator.operatorId,
              operator.email,
              operator.displayName,
              operator.role,
              operator.status,
              operator.personaUserId,
              operator.createdBy,
              operator.createdAt,
              operator.updatedAt,
            ),
          insertAudit(db, audit, false),
        ]);
      } catch (error) {
        if (error instanceof Error && error.message.includes("operators.email"))
          throw new OperatorError("OPERATOR_EMAIL_TAKEN");
        throw error;
      }
    },
    async update(operatorId, change, updatedAt, audit) {
      const role = change.role ?? null;
      const status = change.status ?? null;
      // 不变量按「写后状态」在同一条 UPDATE 里判：写后目标仍是 active 权限管理员，或目录里还有别的 active 权限管理员。
      // 不依赖调用方先读的旧值——并发里目标刚被升为管理员也守得住。
      const [updated] = await db.batch([
        db
          .prepare(
            `UPDATE operators SET role=COALESCE(?,role),status=COALESCE(?,status),
            display_name=COALESCE(?,display_name),updated_at=?
            WHERE operator_id=? AND (
              (COALESCE(?,role)='access_admin' AND COALESCE(?,status)='active')
              OR EXISTS(SELECT 1 FROM operators o
                WHERE o.role='access_admin' AND o.status='active' AND o.operator_id<>?))`,
          )
          .bind(
            role,
            status,
            change.displayName ?? null,
            updatedAt,
            operatorId,
            role,
            status,
            operatorId,
          ),
        insertAudit(db, audit, true),
      ]);
      const current = await findById(operatorId);
      if (current === null) return { kind: "not_found" };
      if (updated === undefined || updated.meta.changes !== 1) return { kind: "last_access_admin" };
      return { kind: "updated", operator: current };
    },
    async setPersona(operatorId, expected, next, updatedAt, audit) {
      // 条件写：期望的旧值仍成立、且新账号此刻没被别的运营人员绑着（唯一索引兜底，这里先挡）才改；审计只随改动落笔。
      const [updated] = await db.batch([
        db
          .prepare(
            `UPDATE operators SET persona_user_id=?,updated_at=?
             WHERE operator_id=? AND persona_user_id IS ?
               AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM operators WHERE persona_user_id=?))`,
          )
          .bind(next, updatedAt, operatorId, expected, next, next),
        insertAudit(db, audit, true),
      ]);
      const current = await findById(operatorId);
      if (current === null) return { kind: "not_found" };
      if (updated !== undefined && updated.meta.changes === 1)
        return { kind: "updated", operator: current };
      if (current.personaUserId !== expected)
        return { kind: "conflict", current: current.personaUserId };
      return { kind: "taken" };
    },
    async appendAudit(entry) {
      await insertAudit(db, entry, false).run();
    },
    async appendAccess(entry) {
      await db
        .prepare(
          `INSERT INTO ops_access_log(access_id,operator_id,resource_kind,resource_id,request_id,created_at)
          VALUES (?,?,?,?,?,?)`,
        )
        .bind(
          entry.accessId,
          entry.operatorId,
          entry.resourceKind,
          entry.resourceId,
          entry.requestId,
          entry.createdAt,
        )
        .run();
    },
    async queryAudit(query) {
      const rows = await logQuery(db, "ops_audit", "audit_id", "target_id", query).all<AuditRow>();
      return logPage(rows.results, query.limit, auditOf, (item) =>
        formatOpsLogCursor(item.createdAt, item.auditId),
      );
    },
    async queryAccess(query) {
      const rows = await logQuery(
        db,
        "ops_access_log",
        "access_id",
        "resource_id",
        query,
      ).all<AccessRow>();
      return logPage(rows.results, query.limit, accessOf, (item) =>
        formatOpsLogCursor(item.createdAt, item.accessId),
      );
    },
  };
}
