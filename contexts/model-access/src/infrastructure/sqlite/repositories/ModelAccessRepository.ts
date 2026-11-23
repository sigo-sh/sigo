import type { ModelAccessMode } from "@sigla/agent-tooling";
import { isoTime } from "@sigla/do-sqlite";

import type { RepositoryContext } from "./context";

/** `model_access` 单行（ADR-0239 §1）。没有行 = `hosted`（新所有者缺省）。 */
export class ModelAccessRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  mode(): ModelAccessMode {
    const [row] = this.ctx.storage.sql
      .exec<{ mode: ModelAccessMode }>("SELECT mode FROM model_access WHERE id = 1")
      .toArray();
    return row?.mode ?? "hosted";
  }

  /** 切换方式；同值不改 `changed_at`。 */
  set(mode: ModelAccessMode): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO model_access (id, mode, changed_at) VALUES (1, ?, ?)
       ON CONFLICT (id) DO UPDATE SET mode = excluded.mode, changed_at = excluded.changed_at
       WHERE model_access.mode <> excluded.mode`,
      mode,
      isoTime(this.ctx.now()),
    );
  }
}
