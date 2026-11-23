// 运营台绑定编辑的判据（ADR-0280 §1 §2 §3，SIGLA-2346）：改绑（Move to group）/ 拆分（Split）/ 合并（Merge into）
// 执行前现算，全部是纯函数；落库与落地由壳编排。
//  * outcome 群不收 asset 市场、asset 群不收 outcome 市场（跨来源拒绝）；
//  * recurring outcome 按系列一群，单期市场不能单独挪（只能整个系列合并）；
//  * 拆分的新群键不能已有活着的群（有就改用 Move to group）；改绑 / 合并的目标不能是已归档的群。
import { groupKeyOrigin } from "../groupMarketBinding";

export type GroupBindingAction = "move" | "split" | "merge";

export type GroupBindingDenial =
  | "INVALID_GROUP_KEY"
  | "SAME_GROUP_KEY"
  | "CROSS_ORIGIN"
  | "SERIES_LOCKED"
  | "KEY_TAKEN"
  | "TARGET_ARCHIVED"
  | "TARGET_NOT_FOUND";

/** 目标群键此刻的样子：已落地（活着 / 已归档）、虚群（有市场会解析到它）、什么都没有。 */
export type GroupBindingTargetState = "active" | "archived" | "virtual" | "none";

/** recurring outcome 系列群（`outcome:recurring:…`）：每期市场自动并入，单期不能单独挪。 */
export function isRecurringSeriesGroupKey(groupKey: string): boolean {
  return groupKey.startsWith("outcome:recurring:");
}

export function groupBindingDenialOf(input: {
  readonly action: GroupBindingAction;
  readonly fromGroupKey: string;
  readonly targetGroupKey: string;
  readonly target: GroupBindingTargetState;
}): GroupBindingDenial | null {
  const from = groupKeyOrigin(input.fromGroupKey);
  const to = groupKeyOrigin(input.targetGroupKey);
  if (from === null || to === null) return "INVALID_GROUP_KEY";
  if (input.fromGroupKey === input.targetGroupKey) return "SAME_GROUP_KEY";
  if (from !== to) return "CROSS_ORIGIN";
  if (input.action !== "merge" && isRecurringSeriesGroupKey(input.fromGroupKey))
    return "SERIES_LOCKED";
  if (input.action === "split")
    return input.target === "active" || input.target === "virtual" ? "KEY_TAKEN" : null;
  if (input.target === "archived") return "TARGET_ARCHIVED";
  if (input.target === "none") return "TARGET_NOT_FOUND";
  return null;
}
