/** 运营人员目录与审计 / 访问日志接口的线格式（SIGLA-2347）。 */
import type { OperatorRole, OperatorStatus, OpsGroupAuditWire } from "./opsApi";
import type { OpsNamesWire } from "./opsModerationWire";

/** 目录卡片：三个角色都能读（审计页按人筛选、显示名与角色）。 */
export interface OperatorCardWire {
  operatorId: string;
  displayName: string;
  role: OperatorRole;
  status: OperatorStatus;
}

/** D1 `ops_audit` 一条。 */
export interface OpsAuditWire {
  source: "ops";
  auditId: string;
  operatorId: string;
  via: "console" | "persona";
  action: string;
  targetKind: string;
  targetId: string;
  reason: string | null;
  detail: Record<string, unknown>;
  requestId: string;
  createdAt: string;
}

/** 按群键并入的群治理审计一条（活群现读群 DO，已删除的读墓碑）。 */
export type OpsMergedGroupAuditWire = OpsGroupAuditWire & {
  source: "group";
  groupId: string;
  groupName: string;
  groupDeleted: boolean;
};

export type OpsAuditItemWire = OpsAuditWire | OpsMergedGroupAuditWire;

export interface OpsAuditPageWire {
  items: OpsAuditItemWire[];
  nextBefore: string | null;
  names: OpsNamesWire;
  /** 目标是群键时：这个键（及跳转用的群 ID，没落地 = null）。 */
  group: { groupKey: string; groupId: string | null; groups: number } | null;
}

/** 访问日志条目的「About」：举报 / 申诉的对象，服务端现查。 */
export type OpsAccessAboutWire =
  | {
      kind: "report";
      targetKind: "dm_message" | "group_message" | "user" | "group";
      targetUserId: string | null;
      targetGroupId: string | null;
      groupOwnerId: string | null;
    }
  | {
      kind: "appeal";
      appellantId: string;
      groupId: string | null;
      dispositionKind: string;
      dispositionAt: string;
      expiresAt: string | null;
    };

export interface OpsAccessWire {
  accessId: string;
  operatorId: string;
  resourceKind: "report" | "appeal" | "dm_conversation";
  resourceId: string;
  requestId: string;
  createdAt: string;
  about: OpsAccessAboutWire | null;
}

export interface OpsAccessPageWire {
  items: OpsAccessWire[];
  nextBefore: string | null;
  names: OpsNamesWire;
}

/** 审计 / 访问日志筛选：人、目标（一个查询词）、时间窗（ISO；`until` 不含）。空串 / null = 不筛。 */
export interface OpsLogFilter {
  operatorId: string;
  targetId: string;
  since: string | null;
  until: string | null;
}
