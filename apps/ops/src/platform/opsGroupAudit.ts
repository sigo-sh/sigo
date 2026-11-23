/**
 * 群治理审计的显示（review B1：群详情与审计页共用）：动作名（运营动作按结构化 `change` 写）与「谁 / 经由」。
 */
import type { OpsGroupAuditWire, OpsGroupLabel, OpsNamesWire } from "./opsApi";
import { actorNameOf, handleOf } from "./opsLabels";
import { overrideChangeText } from "./templateFields";

export const LABEL_NAME: Record<OpsGroupLabel, string> = {
  official: "Official",
  scam: "Scam",
  impersonation: "Impersonation",
};

/** 审计动作名：运营动作按 `change` 写，其余按动作。 */
export function auditActionOf(entry: OpsGroupAuditWire): string {
  const change = entry.change;
  switch (entry.action) {
    case "group_flag":
      if (change?.kind === "label")
        return `${change.on ? "Added" : "Removed"} label ${LABEL_NAME[change.label]}`;
      return "Changed labels";
    case "group_ban":
      return "Took down group";
    case "group_unban":
      return "Undid takedown";
    case "group_moderator":
      if (change?.kind === "role")
        return change.role === "moderator" ? "Appointed moderator" : "Removed moderator";
      return "Changed role";
    case "group_config":
      if (change?.kind === "override")
        return overrideChangeText(change.field, change.from, change.to);
      return "Changed settings";
    case "group_merge":
      return "Merged group";
    case "message_remove":
      return "Removed message";
    case "message_hold":
      return "Held message";
    case "message_release":
      return "Restored message";
    case "member_timeout":
      return "Timed out";
    case "member_untimeout":
      return "Lifted timeout";
    case "member_kick":
      return "Removed from group";
    case "member_ban":
      return "Banned";
    case "member_unban":
      return "Unbanned";
    case "slow_mode":
      return "Changed slow mode";
    default:
      return entry.action;
  }
}

/** 审计的「谁」与「经由」：运营台 · 角色 / 运营账号 / 群角色 / 系统。 */
export function auditActorOf(
  entry: OpsGroupAuditWire,
  names: OpsNamesWire,
): { readonly by: string; readonly via: string } {
  if (entry.actorKind === "system") return { by: actorNameOf(names, entry.actorId), via: "System" };
  if (entry.actorKind === "operator") {
    const by = entry.operatorId === null ? "Operator" : actorNameOf(names, entry.operatorId);
    return {
      by,
      via:
        entry.via === "persona"
          ? `Operator account ${handleOf(names, entry.actorId)}`
          : "Ops console",
    };
  }
  const role = entry.actorRole === null ? "Member" : capitalize(entry.actorRole);
  return { by: handleOf(names, entry.actorId), via: role };
}

export function capitalize(value: string): string {
  return value === "" ? value : `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}
