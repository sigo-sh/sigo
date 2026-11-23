import type { RunLabels } from "../../../../domain/calculators/recall/threadRecall";
import type { RepositoryContext } from "../context";

/**
 * `bot_run_labels`（SIGLA-2019，ADR-0242 §12）：Run 级 coin / oid 标签，线程回读按它过滤。只追加、幂等（主键去重）；
 * 来源只有 tool 入参（Run 收尾）与写回执（审批结算），由调用方守。不随 `runs` 的 90 天保留期删，随 bot 级联删。
 */
export class RunLabelRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  add(botId: string, runId: string, labels: RunLabels): void {
    const rows = [
      ...labels.coins.map((value) => ["coin", value] as const),
      ...labels.oids.map((value) => ["oid", value] as const),
    ];
    if (rows.length === 0) return;
    // bot 已删（删 bot 与回执结算抢跑）就不记：外键会拒，这里先判掉，不让回执结算失败。
    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      if (sql.exec("SELECT 1 FROM bot_bots WHERE bot_id = ?", botId).toArray().length === 0) return;
      for (const [kind, value] of rows) {
        sql.exec(
          "INSERT OR IGNORE INTO bot_run_labels (run_id, bot_id, kind, value) VALUES (?, ?, ?, ?)",
          runId,
          botId,
          kind,
          value,
        );
      }
    });
  }

  of(runId: string): RunLabels {
    const rows = this.ctx.storage.sql
      .exec<{ kind: "coin" | "oid"; value: string }>(
        "SELECT kind, value FROM bot_run_labels WHERE run_id = ? ORDER BY kind, value",
        runId,
      )
      .toArray();
    return {
      coins: rows.filter((row) => row.kind === "coin").map((row) => row.value),
      oids: rows.filter((row) => row.kind === "oid").map((row) => row.value),
    };
  }
}
