import type { RoutineAccess, RoutineOwnerStatus } from "../../value-objects/routine/hostVocab";
import type { RoutineViewBlocker } from "../../value-objects/routine/routineProtocol";
import type { Trigger } from "../../value-objects/routine/trigger";

export type { RoutineViewBlocker };

// Routine 生效式（CONTEXT.md 不变量）：生效 ⇔ 用户开启 ∧ connector 条件引用的连接可用 ∧ 模型接入可用 ∧ 所有者活跃 ∧ 平台未暂停
//（裁决 3；「模型接入可用」取代「凭证可用」，ADR-0239 §1；连接一项 ADR-0297 §6；Routine 不引用 skill，ADR-0370）。现算、不改写 Routine：任一条件
// 不满足时到点不跑、不补跑；恢复后下一个节拍自然生效（托管的额度 / Routine 日内上限跨 UTC 日自动恢复）。

/**
 * 「模型接入可用」的 Routine 口径（SIGLA-1949）：BYOK = 这条 Routine 的模型槽引用的凭证可用（否则 `credential`，ADR-0241 §2）；托管 = 额度未耗尽（否则
 * `allowance_exhausted`）且 Routine 当日花费未到上限（否则 `routine_allowance`）且托管没有熔断（否则 `hosted_unavailable`，
 * SIGLA-1951；平台级，排在所有者自己的两项之后）。
 */
export type RoutineModelAccess =
  "ok" | "credential" | "allowance_exhausted" | "routine_allowance" | "hosted_unavailable";

export interface RoutineActivationInput {
  readonly enabled: boolean;
  /**
   * connector 条件引用的连接对所属 bot 可用（`conditionConnectionsUsable`，ADR-0297 §6）；按 Routine 现算，缺省 true（没有 connector
   * 条件 / 按槽判的整拍门）。
   */
  readonly connectionsUsable?: boolean;
  readonly modelAccess: RoutineModelAccess;
  readonly ownerStatus: RoutineOwnerStatus;
  /** KV 全局 `paused` 的入口判定（读失败已 fail-closed）。 */
  readonly access: RoutineAccess;
}

/** 不生效的第一条原因；按「用户能自己修」到「平台级」排序。null = 生效。 */
export type RoutineBlocker =
  "disabled" | "connection" | Exclude<RoutineModelAccess, "ok"> | "owner_inactive" | "paused";

export function routineBlocker(input: RoutineActivationInput): RoutineBlocker | null {
  if (!input.enabled) return "disabled";
  if (input.connectionsUsable === false) return "connection";
  if (input.modelAccess !== "ok") return input.modelAccess;
  if (input.ownerStatus !== "active") return "owner_inactive";
  if (input.access !== "ok") return input.access;
  return null;
}

/**
 * `RoutineView.blocker`：现算不生效原因，排除 `disabled`（已由 `enabled` 表达用户意图）。
 * `enabled === false` 时恒 null——开关关着就不报其它原因。
 */
export function routineViewBlocker(
  enabled: boolean,
  activation: Omit<RoutineActivationInput, "enabled">,
): RoutineViewBlocker | null {
  if (!enabled) return null;
  const blocker = routineBlocker({ enabled: true, ...activation });
  return blocker === null || blocker === "disabled" ? null : blocker;
}

/** 确定性检查的最小间隔（SIGLA-1625）。 */
export const MIN_CHECK_INTERVAL_MIN = 5;
/** 每次触发都调 LLM 的 Routine 的最小间隔（SIGLA-1625）。 */
export const MIN_LLM_ROUTINE_INTERVAL_MIN = 15;

/**
 * 触发器两次唤起之间的最短间隔（分钟）。定时触发器按日历走：daily / weekdays 相邻两次最近一天（DST 切换日少一小时也远在
 * 15 min 之上），weekly 一周；条件触发器按检查间隔——检查本身确定性、不调模型，命中才调 LLM。webhook 触发器由外部来件唤起，
 * 频率靠入口限额与日量封顶（ADR-0305 §7），不在这里校验 → 恒不违反。
 */
export function minimumIntervalMin(trigger: Trigger): number {
  if (trigger.type === "webhook") return Number.POSITIVE_INFINITY;
  if (trigger.type === "condition") return trigger.intervalMin;
  return trigger.cadence === "weekly" ? 7 * 24 * 60 - 60 : 24 * 60 - 60;
}

/** 创建 / 改触发器时校验最小间隔：定时触发器每次都调 LLM（≥ 15 min），条件触发器先做确定性检查（≥ 5 min）。 */
export function violatesMinimumInterval(trigger: Trigger): boolean {
  const floor = trigger.type === "schedule" ? MIN_LLM_ROUTINE_INTERVAL_MIN : MIN_CHECK_INTERVAL_MIN;
  return minimumIntervalMin(trigger) < floor;
}
