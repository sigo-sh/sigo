// Routine 表单的纯状态与校验（SIGLA-1815，镜像 mobile `useRoutineForm`）：字段 + 触发器草稿（定时 / 条件二选一，新建时可切）
// + 本地校验 + 提交载荷。改已有 Routine 时触发器没动就不提交它——服务端只在触发器变了时把条件重新武装。
// 开关不在表单里（列表行内直接生效）：新建恒开，编辑不提交 `enabled`。
// 「允许自动下单」+ 预算（SIGLA-1835）在表单里：编辑恒提交现值（预算没变服务端不重新起算）。
import type { ModelSlot } from "@sigla/agent-tooling";
import type { ConditionTriggerDraft, ScheduleDraft, Trigger } from "@sigla/routines";
import {
  conditionTriggerOf,
  defaultConditionTriggerDraft,
  defaultScheduleDraft,
  draftOf,
  draftOfConditionTrigger,
  ROUTINE_NAME_MAX_LENGTH,
  ROUTINE_TASK_MAX_LENGTH,
  triggerOf,
} from "@sigla/routines/shell";
import type { AutoTradeDraft } from "@sigla/trade-execution";
import { autoTradeDraftOf, autoTradeOf } from "@sigla/trade-execution/shell";

export type RoutineTriggerType = "schedule" | "condition" | "webhook";

/** 表单的初值来源：已有 Routine，或对话里 bot 提议的草稿（形状相同）。 */
export interface RoutineSeed {
  readonly name: string;
  readonly task: string;
  readonly trigger: Trigger;
  readonly modelSlot: ModelSlot;
  /** 已有 Routine 的「允许自动下单」现值；bot 提议的草稿没有（恒不开）。 */
  readonly autoTrade?: { readonly budgetUsd: string } | null;
  /** 「允许使用你的电脑」（SIGLA-2259）：已有 Routine 的现值，或 bot 提案里已解析的那台。 */
  readonly desktopNodeId?: string | null;
}

export interface RoutineFormState {
  readonly name: string;
  readonly task: string;
  readonly modelSlot: ModelSlot;
  readonly triggerType: RoutineTriggerType;
  readonly schedule: ScheduleDraft;
  readonly condition: ConditionTriggerDraft;
  readonly autoTrade: AutoTradeDraft;
  /** 「允许使用你的电脑」：null = 关，否则是一台电脑的 `nodeId`。 */
  readonly desktopNodeId: string | null;
}

export function initRoutineForm(seed: RoutineSeed | undefined, tz: string): RoutineFormState {
  const trigger = seed?.trigger;
  return {
    name: seed?.name ?? "",
    task: seed?.task ?? "",
    modelSlot: seed?.modelSlot ?? "chat",
    triggerType: trigger?.type ?? "schedule",
    schedule: trigger?.type === "schedule" ? draftOf(trigger) : defaultScheduleDraft(tz),
    condition:
      trigger?.type === "condition"
        ? draftOfConditionTrigger(trigger)
        : defaultConditionTriggerDraft(),
    autoTrade: autoTradeDraftOf(seed?.autoTrade),
    desktopNodeId: seed?.desktopNodeId ?? null,
  };
}

/**
 * 新建时切触发器形态顺带换缺省模型槽：条件 Routine 命中才调模型、频繁，缺省巡检槽；
 * 定时报告 / webhook 来件缺省对话槽（用户仍可再改）。
 */
export function withTriggerType(
  state: RoutineFormState,
  triggerType: RoutineTriggerType,
): RoutineFormState {
  return { ...state, triggerType, modelSlot: triggerType === "condition" ? "check" : "chat" };
}

export function formTrigger(state: RoutineFormState): Trigger | null {
  if (state.triggerType === "webhook") return { type: "webhook", v: 1 };
  return state.triggerType === "schedule"
    ? triggerOf(state.schedule)
    : conditionTriggerOf(state.condition);
}

export function isRoutineFormValid(state: RoutineFormState): boolean {
  const name = state.name.trim();
  const task = state.task.trim();
  return (
    name.length > 0 &&
    name.length <= ROUTINE_NAME_MAX_LENGTH &&
    task.length > 0 &&
    task.length <= ROUTINE_TASK_MAX_LENGTH &&
    formTrigger(state) !== null &&
    autoTradeOf(state.autoTrade) !== undefined
  );
}

export type RoutineWrite =
  | {
      readonly kind: "create";
      readonly input: {
        readonly name: string;
        readonly task: string;
        readonly modelSlot: ModelSlot;
        readonly trigger: Trigger;
        readonly enabled: true;
        readonly autoTrade: { readonly budgetUsd: string } | null;
        readonly desktopNodeId: string | null;
      };
    }
  | {
      readonly kind: "update";
      readonly patch: {
        readonly name: string;
        readonly task: string;
        readonly modelSlot: ModelSlot;
        readonly trigger?: Trigger;
        /** 不带 = 不动执行环境里的授权（授权读不到时不能按表单里的「关」去关掉它，SIG-47）。 */
        readonly autoTrade?: { readonly budgetUsd: string } | null;
        /** 只在真的改绑时提交：绑定的电脑被移除后保留原 id，别的字段照常能存（SIGLA-2259）。 */
        readonly desktopNodeId?: string | null;
      };
    };

/** 表单 → 写入载荷；表单不合法返回 null。`original` 缺省 = 新建。 */
export function buildRoutineWrite(
  state: RoutineFormState,
  original:
    | {
        readonly trigger: Trigger;
        readonly desktopNodeId?: string | null;
        /** 执行环境读不到授权（SIG-47）：改时不提交自动下单。 */
        readonly autoTradeUnavailable?: boolean;
      }
    | undefined,
): RoutineWrite | null {
  const trigger = formTrigger(state);
  const draftAutoTrade = autoTradeOf(state.autoTrade);
  if (!isRoutineFormValid(state) || trigger === null || draftAutoTrade === undefined) return null;
  // webhook 触发器（ADR-0305 §6 / §9）：不绑电脑；自动下单建时不带（只在手机上打开），改时照表单提交——web 上只能关、调低，
  // 打开 / 调高由服务端按会话端拒（PHONE_REQUIRED）。
  const webhook = trigger.type === "webhook";
  const autoTrade = webhook && original === undefined ? null : draftAutoTrade;
  const desktopNodeId = webhook ? null : state.desktopNodeId;
  const fields = {
    name: state.name.trim(),
    task: state.task.trim(),
    modelSlot: state.modelSlot,
    autoTrade,
  };
  if (original === undefined)
    return {
      kind: "create",
      input: {
        ...fields,
        trigger,
        enabled: true,
        desktopNodeId,
      },
    };
  const triggerChanged = !sameJson(trigger, original.trigger);
  const desktopNodeChanged = desktopNodeId !== (original.desktopNodeId ?? null);
  const { autoTrade: _autoTrade, ...withoutAutoTrade } = fields;
  return {
    kind: "update",
    patch: {
      ...(original.autoTradeUnavailable === true ? withoutAutoTrade : fields),
      ...(triggerChanged ? { trigger } : {}),
      ...(desktopNodeChanged ? { desktopNodeId } : {}),
    },
  };
}

/** 结构相等，不看键序（服务端回的 trigger 与表单重建的键序可能不同）。 */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => key in right && sameJson(left[key], right[key]));
}
