// Routine 表单的状态与提交（SIGLA-1660 / 1661）：字段 + 触发器草稿（定时 / 条件二选一，新建时可切）+ 本地校验 + 建 / 改
// mutation。改已有 Routine 时触发器形态固定（定时改时间表、条件改条件），触发器没动就不提交它——服务端只在触发器变了时把
// 条件重新武装。开关不在表单里（SIGLA-1684：列表行内直接生效）：新建恒开，编辑不提交 `enabled`。
// 「允许自动下单」+ 预算（SIGLA-1835）在表单里：编辑恒提交现值（预算没变服务端不重新起算）。
import { useState } from "react";

import type { ModelSlot } from "@sigla/agent-tooling";
import {
  useCreateRoutine,
  useUpdateRoutine,
  type BotRoutineFailure,
  type ConditionTriggerDraft,
  type RoutineView,
  type ScheduleDraft,
  type Trigger,
} from "@sigla/routines";
import {
  conditionTriggerOf,
  defaultConditionTriggerDraft,
  defaultScheduleDraft,
  draftOf,
  draftOfConditionTrigger,
  ROUTINE_NAME_MAX_LENGTH,
  ROUTINE_TASK_MAX_LENGTH,
  routineFailureOf,
  triggerOf,
} from "@sigla/routines/shell";
import type { AutoTradeDraft } from "@sigla/trade-execution";
import { autoTradeDraftOf, autoTradeOf } from "@sigla/trade-execution/shell";

import { useRoutineGrantWriter } from "../../../platform/bot/useRoutineGrantWriter";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";

export function useRoutineForm({
  session,
  botId,
  routine,
  deviceTimeZone,
  onSaved,
  onGrantFailed,
}: {
  session: UserSessionMetadata;
  botId: string;
  /** 不传 = 新建。 */
  routine: RoutineView | undefined;
  deviceTimeZone: string;
  onSaved: () => void;
  /** 新建的 Routine 已存好、但「允许自动下单」没写进执行环境：表单照常收起，由持有者提示原因。 */
  onGrantFailed?: (failure: BotRoutineFailure) => void;
}) {
  const grants = useRoutineGrantWriter(session);
  const create = useCreateRoutine(session, botId, grants);
  const update = useUpdateRoutine(session, botId, routine?.routineId ?? "", grants);
  const scheduleTrigger = routine?.trigger.type === "schedule" ? routine.trigger : undefined;
  const conditionTrigger = routine?.trigger.type === "condition" ? routine.trigger : undefined;
  // webhook（SIGLA-2439 / 2447）：新建可选 webhook（没有触发器字段，地址建好后在编辑 sheet 里生成）；改已有 Routine 时触发器形态固定。
  const [triggerType, setTriggerType] = useState<"schedule" | "condition" | "webhook">(
    routine?.trigger.type ?? "schedule",
  );
  const [conditionDraft, setConditionDraft] = useState<ConditionTriggerDraft>(
    conditionTrigger === undefined
      ? defaultConditionTriggerDraft()
      : draftOfConditionTrigger(conditionTrigger),
  );

  const [name, setName] = useState(routine?.name ?? "");
  const [task, setTask] = useState(routine?.task ?? "");
  const [modelSlot, setModelSlot] = useState<ModelSlot>(routine?.modelSlot ?? "chat");
  const [draft, setDraft] = useState<ScheduleDraft>(
    scheduleTrigger === undefined ? defaultScheduleDraft(deviceTimeZone) : draftOf(scheduleTrigger),
  );

  const [autoTradeDraft, setAutoTradeDraft] = useState<AutoTradeDraft>(
    autoTradeDraftOf(routine?.autoTrade),
  );
  // 「允许使用你的电脑」（SIGLA-2265，规格 §6）：null = 关；名字与「已移除」由表单按执行端列表现算。
  const [desktopNodeId, setDesktopNodeId] = useState<string | null>(routine?.desktopNodeId ?? null);

  const trimmedName = name.trim();
  const autoTrade = autoTradeOf(autoTradeDraft);
  const trimmedTask = task.trim();
  const trigger: Trigger | null =
    triggerType === "webhook"
      ? { type: "webhook", v: 1 }
      : triggerType === "schedule"
        ? triggerOf(draft)
        : conditionTriggerOf(conditionDraft);
  const valid =
    trimmedName.length > 0 &&
    trimmedName.length <= ROUTINE_NAME_MAX_LENGTH &&
    trimmedTask.length > 0 &&
    trimmedTask.length <= ROUTINE_TASK_MAX_LENGTH &&
    trigger !== null &&
    autoTrade !== undefined;
  const saving = create.isPending || update.isPending;

  const submit = () => {
    if (!valid || saving || trigger === null || autoTrade === undefined) return;
    const fields = { name: trimmedName, task: trimmedTask, modelSlot, autoTrade };
    if (routine === undefined) {
      create.mutate(
        { ...fields, trigger, enabled: true, desktopNodeId },
        {
          // Routine 已建好：授权没写成也收起表单（防重复建），原因交持有者提示
          onSuccess: ({ grantFailure }) => {
            onSaved();
            if (grantFailure !== null) onGrantFailed?.(grantFailure);
          },
        },
      );
      return;
    }
    const triggerChanged = JSON.stringify(trigger) !== JSON.stringify(routine.trigger);
    // 绑定没动就不提交它：服务端只在变了时重新校验那台电脑还在、还开着（SIGLA-2259）。
    const desktopNodeChanged = desktopNodeId !== routine.desktopNodeId;
    // 授权读不到（SIG-47）：不知道开没开，不提交自动下单，免得按表单里的「关」把执行环境里开着的授权关掉
    const { autoTrade: _autoTrade, ...withoutAutoTrade } = fields;
    update.mutate(
      {
        ...(routine.autoTradeUnavailable ? withoutAutoTrade : fields),
        ...(triggerChanged ? { trigger } : {}),
        ...(desktopNodeChanged ? { desktopNodeId } : {}),
      },
      { onSuccess: onSaved },
    );
  };

  return {
    name,
    setName,
    task,
    setTask,
    modelSlot,
    setModelSlot,
    desktopNodeId,
    setDesktopNodeId,
    draft,
    patchDraft: (patch: Partial<ScheduleDraft>) => setDraft({ ...draft, ...patch }),
    /** 触发器形态：新建时可切，改已有 Routine 时固定。 */
    triggerType,
    // 新建时切形态顺带换缺省模型槽：条件 Routine 命中才调模型、频繁，缺省巡检槽；定时 / webhook 缺省对话槽（用户仍可再改）。
    setTriggerType:
      routine === undefined
        ? (type: "schedule" | "condition" | "webhook") => {
            setTriggerType(type);
            setModelSlot(type === "condition" ? "check" : "chat");
          }
        : undefined,
    conditionDraft,
    setConditionDraft,
    autoTradeDraft,
    setAutoTradeDraft,
    valid,
    saving,
    failure: routineFailureOf(create.error ?? update.error),
    submit,
  };
}
