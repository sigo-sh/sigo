// 群视图里「我在本群能做什么」的两项能力（SIG-31，从壳的 presentViewFor 逐字搬来）。
// 只控壳上露不露入口；群 DO 与审核路由每次仍现查，这里不是权威判定。
import type { GroupOrigin, GroupRole } from "../../social.types";
import { isGroupStaff } from "../groupRoles";

export interface GroupCapabilitiesInput {
  readonly origin: GroupOrigin;
  readonly official: boolean;
  readonly myRole: GroupRole | null;
  /** 在职运营人员 ID（运营人员目录现查）；null = 不是运营人员。 */
  readonly operatorId: string | null;
}

export interface GroupCapabilities {
  readonly canMentionAll: boolean;
  readonly canModerate: boolean;
}

/**
 * `@全体`（ADR-0282 R9，SIGLA-2312）：自动群 / 官方群只给运营人员（群角色不豁免）；自建群 = admin 及以上。
 * 群内处置（ADR-0282 §4）：运营人员或群 staff。
 */
export function groupCapabilitiesOf(input: GroupCapabilitiesInput): GroupCapabilities {
  const operator = input.operatorId !== null;
  const restrictedToOperator = input.origin !== "user" || input.official;
  const canMentionAll = restrictedToOperator
    ? operator
    : input.myRole === "admin" || input.myRole === "owner";
  const canModerate = operator || (input.myRole !== null && isGroupStaff(input.myRole));
  return { canMentionAll, canModerate };
}
