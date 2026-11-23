import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import type { RepositoryContext } from "./context";

/** `te_marks` 里的几个名字（SIG-88）。 */
export type ExecutionMarkName =
  /** 委托巡检的下一拍（epoch ms）。 */
  | "delegation_sweep_at"
  /** strategy 顺带报的实盘部署数（`LiveDeploymentReport`）。 */
  | "live_deployment_report"
  /** 所有者 user_id（DO 名；alarm 唤醒时拿不到名字，按它回读）。 */
  | "owner_id";

/** `te_marks`：DO 节拍与续期提醒要记住的几个值（按名字一行，JSON）。 */
export class MarkRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(name: ExecutionMarkName): unknown {
    const [row] = this.ctx.storage.sql
      .exec<{ value_json: string }>(`SELECT value_json FROM te_marks WHERE name = ?`, name)
      .toArray();
    return row === undefined ? null : fromJson(row.value_json);
  }

  set(name: ExecutionMarkName, value: unknown): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO te_marks (name, value_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (name) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      name,
      toJson(value),
      isoTime(this.ctx.now()),
    );
  }

  delete(name: ExecutionMarkName): void {
    this.ctx.storage.sql.exec(`DELETE FROM te_marks WHERE name = ?`, name);
  }
}
