import type { ModelSlot } from "@sigla/agent-tooling";
import { fromFlag, fromJson, isoTime, toFlag, toJson } from "@sigla/do-sqlite";

import {
  USER_TASK_SOURCE,
  type Routine,
  type RoutineTaskSource,
} from "../../../domain/entities/routine";
import type { CheckError } from "../../../domain/value-objects/routine/routineEnums";
import { TriggerSchema, type Trigger } from "../../../domain/value-objects/routine/trigger";
import { rebuildConditionStates } from "./ConditionStateRepository";
import type { RepositoryContext } from "./context";

type RoutineRow = {
  routine_id: string;
  bot_id: string;
  name: string;
  task: string;
  trigger_json: string;
  model_slot: ModelSlot;
  enabled: number;
  next_fire_at: string | null;
  last_checked_at: string | null;
  last_error: CheckError | null;
  last_pushed_at: string | null;
  check_failures: number;
  task_source_run_id: string | null;
  task_untrusted: number;
  desktop_node_id: string | null;
  created_at: string;
  updated_at: string;
};

const ROUTINE_COLUMNS = `routine_id, bot_id, name, task, trigger_json, model_slot, enabled, next_fire_at,
  last_checked_at, last_error, last_pushed_at, check_failures,
  task_source_run_id, task_untrusted, desktop_node_id, created_at, updated_at`;

export interface CreateRoutineInput {
  readonly botId: string;
  readonly name: string;
  readonly task: string;
  readonly trigger: Trigger;
  readonly modelSlot: ModelSlot;
  readonly enabled: boolean;
  readonly nextFireAt: string | null;
  /** 缺省 = 用户写的。 */
  readonly taskSource?: RoutineTaskSource;
  /** 「允许使用你的电脑」绑定的电脑；缺省 = 关。 */
  readonly desktopNodeId?: string | null;
}

export interface UpdateRoutineInput {
  readonly name: string;
  readonly task: string;
  readonly trigger: Trigger;
  readonly modelSlot: ModelSlot;
  readonly nextFireAt: string | null;
  readonly desktopNodeId: string | null;
}

/**
 * `routines`（SIGLA-1648 §1.5）。`trigger_json` 落库前、读出后都过 `TriggerSchema`——库里永不存
 * 未校验的条件。条件 Routine 新建 / 触发器有变 ⇒ 同一事务里把条件状态整组重建成「待命 + 首检定基线」
 *（§1.6「编辑 trigger ⇒ 删行重建」）。
 */
export class RoutineRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  list(): Routine[] {
    return this.select("ORDER BY routine_id");
  }

  listByBot(botId: string): Routine[] {
    return this.select("WHERE bot_id = ? ORDER BY routine_id", botId);
  }

  /** 所有者名下开着的 Routine 数（跨 bot 合计，生效 Routine 上限的计数口径）。 */
  countEnabled(): number {
    return this.ctx.storage.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM routine_routines WHERE enabled = 1")
      .one().n;
  }

  get(routineId: string): Routine | null {
    return this.select("WHERE routine_id = ?", routineId)[0] ?? null;
  }

  create(input: CreateRoutineInput): Routine {
    const trigger = TriggerSchema.parse(input.trigger);
    const at = isoTime(this.ctx.now());
    const routine: Routine = {
      routineId: this.ctx.newId(),
      botId: input.botId,
      name: input.name,
      task: input.task,
      trigger,
      modelSlot: input.modelSlot,
      enabled: input.enabled,
      nextFireAt: input.nextFireAt,
      lastCheckedAt: null,
      lastError: null,
      lastPushedAt: null,
      checkFailures: 0,
      taskSource: input.taskSource ?? USER_TASK_SOURCE,
      desktopNodeId: input.desktopNodeId ?? null,
      createdAt: at,
      updatedAt: at,
    };
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO routine_routines (${ROUTINE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        routine.routineId,
        routine.botId,
        routine.name,
        routine.task,
        toJson(routine.trigger),
        routine.modelSlot,
        toFlag(routine.enabled),
        routine.nextFireAt,
        routine.lastCheckedAt,
        routine.lastError,
        routine.lastPushedAt,
        routine.checkFailures,
        routine.taskSource.sourceRunId,
        toFlag(routine.taskSource.untrusted),
        routine.desktopNodeId,
        routine.createdAt,
        routine.updatedAt,
      );
      if (trigger.type === "condition") {
        rebuildConditionStates(
          this.ctx.storage.sql,
          routine.routineId,
          trigger.conditions.length,
          at,
        );
      }
    });
    return routine;
  }

  update(routineId: string, input: UpdateRoutineInput): void {
    const trigger = TriggerSchema.parse(input.trigger);
    const triggerJson = toJson(trigger);
    const at = isoTime(this.ctx.now());
    this.ctx.storage.transactionSync(() => {
      const [previous] = this.ctx.storage.sql
        .exec<{ trigger_json: string }>(
          "SELECT trigger_json FROM routine_routines WHERE routine_id = ?",
          routineId,
        )
        .toArray();
      this.ctx.storage.sql.exec(
        `UPDATE routine_routines SET name = ?, task = ?, trigger_json = ?, model_slot = ?, next_fire_at = ?,
           desktop_node_id = ?, updated_at = ? WHERE routine_id = ?`,
        input.name,
        input.task,
        triggerJson,
        input.modelSlot,
        input.nextFireAt,
        input.desktopNodeId,
        at,
        routineId,
      );
      // 只有触发器变了才回到待命：条件状态整组重建（定时触发器即清空）。只改名字 / task
      // 不动待命状态，免得已成立的条件被重新武装再命中一次。
      if (previous && previous.trigger_json !== triggerJson) {
        rebuildConditionStates(
          this.ctx.storage.sql,
          routineId,
          trigger.type === "condition" ? trigger.conditions.length : 0,
          at,
        );
      }
    });
  }

  setEnabled(routineId: string, enabled: boolean): void {
    this.ctx.storage.sql.exec(
      "UPDATE routine_routines SET enabled = ?, updated_at = ? WHERE routine_id = ?",
      toFlag(enabled),
      isoTime(this.ctx.now()),
      routineId,
    );
  }

  /** 改 task 的来源（SIGLA-2027）：确认卡改 task 时记提出它的 Run，表单改 task 时清回用户写的。 */
  setTaskSource(routineId: string, source: RoutineTaskSource): void {
    this.ctx.storage.sql.exec(
      "UPDATE routine_routines SET task_source_run_id = ?, task_untrusted = ? WHERE routine_id = ?",
      source.sourceRunId,
      toFlag(source.untrusted),
      routineId,
    );
  }

  setNextFireAt(routineId: string, nextFireAt: string | null): void {
    this.ctx.storage.sql.exec(
      "UPDATE routine_routines SET next_fire_at = ? WHERE routine_id = ?",
      nextFireAt,
      routineId,
    );
  }

  /**
   * 一次检查结束：成功清 `last_error` 与连续失败计数，失败写原因码、计数 +1（不产生 Run，裁决 1）。
   * `last_checked_at` 两种都记——退避从最近一次尝试起算。
   */
  recordCheck(routineId: string, error: CheckError | null): void {
    this.ctx.storage.sql.exec(
      `UPDATE routine_routines SET last_checked_at = ?, last_error = ?,
         check_failures = CASE WHEN ? IS NULL THEN 0 ELSE check_failures + 1 END
       WHERE routine_id = ?`,
      isoTime(this.ctx.now()),
      error,
      error,
      routineId,
    );
  }

  markPushed(routineId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE routine_routines SET last_pushed_at = ? WHERE routine_id = ?",
      isoTime(this.ctx.now()),
      routineId,
    );
  }

  /** 硬删；condition_states / webhook 记录级联删除；该 Routine 的 Run 保留，`routine_id` 置空由宿主端口 `detachRoutine` 做。 */
  delete(routineId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM routine_routines WHERE routine_id = ?", routineId);
  }

  /**
   * 删 bot 的联动（原外键 `bot_bots ON DELETE CASCADE` 的应用层替身，ADR-0327 §4）：该 bot 的 Routine 连同条件状态 / webhook 记录一并删。
   * 它们的 Run 随 bot 一起被核心删掉，不必置空。
   */
  removeBot(botId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM routine_routines WHERE bot_id = ?", botId);
  }

  private select(where: string, ...bindings: string[]): Routine[] {
    return this.ctx.storage.sql
      .exec<RoutineRow>(`SELECT ${ROUTINE_COLUMNS} FROM routine_routines ${where}`, ...bindings)
      .toArray()
      .map(toRoutine);
  }
}

function toRoutine(row: RoutineRow): Routine {
  return {
    routineId: row.routine_id,
    botId: row.bot_id,
    name: row.name,
    task: row.task,
    trigger: TriggerSchema.parse(fromJson(row.trigger_json)),
    modelSlot: row.model_slot,
    enabled: fromFlag(row.enabled),
    nextFireAt: row.next_fire_at,
    lastCheckedAt: row.last_checked_at,
    lastError: row.last_error,
    lastPushedAt: row.last_pushed_at,
    checkFailures: row.check_failures,
    taskSource: { sourceRunId: row.task_source_run_id, untrusted: fromFlag(row.task_untrusted) },
    desktopNodeId: row.desktop_node_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
