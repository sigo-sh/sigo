import { fromFlag, fromJson, isoTime, toFlag, toJson } from "@sigla/do-sqlite";

import {
  ConditionSnapshotSchema,
  type ConditionSnapshot,
  type ConditionState,
} from "../../../domain/entities/routine";
import type { RepositoryContext } from "./context";

type ConditionStateRow = {
  routine_id: string;
  idx: number;
  armed: number;
  baseline_pending: number;
  snapshot_json: string | null;
  updated_at: string;
};

export interface SaveConditionStateInput {
  readonly routineId: string;
  readonly idx: number;
  readonly armed: boolean;
  readonly baselinePending: boolean;
  readonly snapshot: ConditionSnapshot | null;
}

/**
 * 新建 / 改触发器后整组重建（SIGLA-1648 §1.6「删行重建」）：`count` 行全部待命、首检只定基线、没有快照。
 * 由 `RoutineRepository` 在写 Routine 的同一事务里调，故只收 SQL 执行器。
 */
export function rebuildConditionStates(
  sql: RepositoryContext["storage"]["sql"],
  routineId: string,
  count: number,
  at: string,
): void {
  sql.exec("DELETE FROM routine_condition_states WHERE routine_id = ?", routineId);
  for (let idx = 0; idx < count; idx += 1) {
    sql.exec(
      `INSERT INTO routine_condition_states (routine_id, idx, armed, baseline_pending, snapshot_json, updated_at)
       VALUES (?, ?, 1, 1, NULL, ?)`,
      routineId,
      idx,
      at,
    );
  }
}

/** `condition_states`（SIGLA-1648 §1.6）：每条件一行的待命 / 基线 / 上次读数。 */
export class ConditionStateRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  listByRoutine(routineId: string): ConditionState[] {
    return this.ctx.storage.sql
      .exec<ConditionStateRow>(
        `SELECT routine_id, idx, armed, baseline_pending, snapshot_json, updated_at
         FROM routine_condition_states WHERE routine_id = ? ORDER BY idx`,
        routineId,
      )
      .toArray()
      .map(toState);
  }

  save(input: SaveConditionStateInput): void {
    const snapshot = input.snapshot === null ? null : ConditionSnapshotSchema.parse(input.snapshot);
    this.ctx.storage.sql.exec(
      `INSERT INTO routine_condition_states (routine_id, idx, armed, baseline_pending, snapshot_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (routine_id, idx) DO UPDATE SET armed = excluded.armed,
         baseline_pending = excluded.baseline_pending, snapshot_json = excluded.snapshot_json,
         updated_at = excluded.updated_at`,
      input.routineId,
      input.idx,
      toFlag(input.armed),
      toFlag(input.baselinePending),
      snapshot === null ? null : toJson(snapshot),
      isoTime(this.ctx.now()),
    );
  }

  /** 一条 Routine 关了又开：其条件回到待命、首检只定基线（关着期间的变化不补报）。 */
  resetRoutineToBaseline(routineId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE routine_condition_states SET armed = 1, baseline_pending = 1, updated_at = ? WHERE routine_id = ?",
      isoTime(this.ctx.now()),
      routineId,
    );
  }

  /** 恢复 / 唤醒：全部条件回到待命且首检只定基线（SIGLA-1624）。 */
  resetAllToBaseline(): void {
    this.ctx.storage.sql.exec(
      "UPDATE routine_condition_states SET armed = 1, baseline_pending = 1, updated_at = ?",
      isoTime(this.ctx.now()),
    );
  }
}

function toState(row: ConditionStateRow): ConditionState {
  return {
    routineId: row.routine_id,
    idx: row.idx,
    armed: fromFlag(row.armed),
    baselinePending: fromFlag(row.baseline_pending),
    snapshot:
      row.snapshot_json === null
        ? null
        : ConditionSnapshotSchema.parse(fromJson(row.snapshot_json)),
    updatedAt: row.updated_at,
  };
}
