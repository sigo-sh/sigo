/**
 * 群详情页的统一读模型（SIGLA-2345）：活着的群 / 已删除墓碑（`GET /groups/:id`）与虚群（`GET /group-keys/:key`）
 * 摆成同一形状，页面按 `lifecycle` 与来源决定页签、动作与文案。只做摆放与格式化，判定在服务端。
 */
import type {
  OpsGroupAuditWire,
  OpsGroupDetailWire,
  OpsGroupLabel,
  OpsGroupLifecycle,
  OpsGroupOrigin,
  OpsGroupStaffWire,
  OpsNamesWire,
  OpsVirtualGroupWire,
} from "../../platform/opsApi";
import { labelsOf } from "./peopleView";

export type GroupKind = "auto" | "official" | "user";

export interface GroupBindingRow {
  readonly marketRef: string;
  readonly label: string;
  readonly source: "auto" | "operator";
  readonly boundAt: string | null;
  readonly tradable: boolean | null;
}

export interface GroupModel {
  readonly groupId: string | null;
  readonly groupKey: string | null;
  readonly name: string;
  readonly origin: OpsGroupOrigin;
  readonly kind: GroupKind;
  readonly visibility: "public" | "private";
  readonly labels: readonly OpsGroupLabel[];
  readonly lifecycle: OpsGroupLifecycle;
  readonly takedown: OpsGroupDetailWire["group"]["takedown"];
  readonly createdAt: string | null;
  readonly archivedAt: string | null;
  readonly untradableSince: string | null;
  readonly deletedAt: string | null;
  readonly deletedReason: OpsGroupDetailWire["group"]["deletedReason"];
  readonly deletesAt: string | null;
  readonly ownerId: string | null;
  readonly memberCount: number;
  readonly messages24h: number;
  readonly templateKind: "asset" | "outcome" | null;
  readonly templateVersion: number | null;
  readonly overriddenFields: number;
  readonly redirectName: string | null;
  readonly channels: readonly string[];
  readonly bindings: readonly GroupBindingRow[] | null;
  readonly staff: readonly OpsGroupStaffWire[];
  readonly audit: readonly OpsGroupAuditWire[];
  readonly names: OpsNamesWire;
}

const EMPTY_NAMES: OpsNamesWire = { users: {}, groups: {}, operators: {} };

function kindOf(origin: OpsGroupOrigin, officialGroup: boolean): GroupKind {
  if (origin !== "user") return "auto";
  return officialGroup ? "official" : "user";
}

export function groupModelOf(detail: OpsGroupDetailWire): GroupModel {
  const { group } = detail;
  const kind = kindOf(group.origin, group.officialGroup);
  return {
    groupId: group.groupId,
    groupKey: group.groupKey,
    name: group.name,
    origin: group.origin,
    kind,
    visibility: group.visibility,
    labels: labelsOf(group),
    lifecycle: group.lifecycle,
    takedown: group.takedown,
    createdAt: group.createdAt,
    archivedAt: group.archivedAt,
    untradableSince: group.untradableSince,
    deletedAt: group.deletedAt,
    deletedReason: group.deletedReason,
    deletesAt: group.deletesAt,
    ownerId: group.ownerId,
    memberCount: group.memberCount,
    messages24h: group.messages24h,
    templateKind: group.templateKind,
    templateVersion: group.templateVersion,
    overriddenFields: group.overriddenFields,
    redirectName: group.redirectName,
    channels: group.channels.map((channel) => channel.name),
    bindings: kind === "auto" ? detail.bindings : null,
    staff: detail.staff,
    audit: detail.audit,
    names: detail.names,
  };
}

export function virtualGroupModelOf(virtual: OpsVirtualGroupWire): GroupModel {
  return {
    groupId: null,
    groupKey: virtual.groupKey,
    name: virtual.name,
    origin: virtual.origin,
    kind: "auto",
    visibility: virtual.visibility,
    labels: labelsOf(virtual),
    lifecycle: "virtual",
    takedown: null,
    createdAt: null,
    archivedAt: null,
    untradableSince: null,
    deletedAt: null,
    deletedReason: null,
    deletesAt: null,
    ownerId: null,
    memberCount: 0,
    messages24h: 0,
    templateKind: virtual.templateKind,
    templateVersion: virtual.templateVersion,
    overriddenFields: 0,
    redirectName: null,
    channels: [],
    bindings: virtual.matchedMarkets.map((market) => ({
      marketRef: market.ref,
      label: market.label,
      source: "auto",
      boundAt: null,
      tradable: true,
    })),
    staff: [],
    audit: [],
    names: EMPTY_NAMES,
  };
}

export type GroupTab = "overview" | "overrides" | "moderators" | "audit";

/** 页签：已删除只剩 Overview / Audit；自动群有 Overrides；自建群的人员页签叫 Roles（只读）。 */
export function groupTabsOf(model: GroupModel): readonly { key: GroupTab; label: string }[] {
  if (model.lifecycle === "deleted")
    return [
      { key: "overview", label: "Overview" },
      { key: "audit", label: "Audit" },
    ];
  if (model.kind === "auto")
    return [
      { key: "overview", label: "Overview" },
      { key: "overrides", label: "Overrides" },
      { key: "moderators", label: "Moderators" },
      { key: "audit", label: "Audit" },
    ];
  return [
    { key: "overview", label: "Overview" },
    {
      key: "moderators",
      label: model.kind === "user" ? "Roles" : "Moderators",
    },
    { key: "audit", label: "Audit" },
  ];
}

/** 被取缔 = 自建群归档且有取缔记录。 */
export function takenDownOf(model: GroupModel): boolean {
  return model.lifecycle === "archived" && model.takedown !== null;
}
