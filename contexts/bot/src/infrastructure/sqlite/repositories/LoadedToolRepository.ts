import type { LoadedToolEntry } from "@sigla/agent-harness";
import { isoTime } from "@sigla/do-sqlite";

import type { RepositoryContext } from "./context";

type LoadedToolRow = { tool: string; loaded_at: string; last_used_at: string | null };

/**
 * `bot_loaded_tools`（SIGLA-1825；限额 + LRU 见 SIGLA-2388 / ADR-0294 §6）：每个 bot 一份已加载集，聊天与 Routine 共用。加入与淘汰
 * 由 `admitLoadedTools` 算好后经 `apply` 一并落盘；调用过的 tool 记 `last_used_at`；授予下调（关掉 venue）时按 tool 移出。
 */
export class LoadedToolRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 已加载的 tool 名，按首次加载先后。 */
  list(botId: string): string[] {
    return this.entries(botId).map((entry) => entry.tool);
  }

  entries(botId: string): LoadedToolEntry[] {
    return this.ctx.storage.sql
      .exec<LoadedToolRow>(
        "SELECT tool, loaded_at, last_used_at FROM bot_loaded_tools WHERE bot_id = ? ORDER BY rowid",
        botId,
      )
      .toArray()
      .map((row) => ({ tool: row.tool, loadedAt: row.loaded_at, lastUsedAt: row.last_used_at }));
  }

  /** 同一事务里移出 `remove`、加入 `add`（已在的忽略）。 */
  apply(
    botId: string,
    change: { readonly add: readonly string[]; readonly remove: readonly string[] },
  ): void {
    if (change.add.length === 0 && change.remove.length === 0) return;
    const loadedAt = isoTime(this.ctx.now());
    this.ctx.storage.transactionSync(() => {
      for (const tool of change.remove) {
        this.ctx.storage.sql.exec(
          "DELETE FROM bot_loaded_tools WHERE bot_id = ? AND tool = ?",
          botId,
          tool,
        );
      }
      for (const tool of change.add) {
        this.ctx.storage.sql.exec(
          "INSERT OR IGNORE INTO bot_loaded_tools (bot_id, tool, loaded_at) VALUES (?, ?, ?)",
          botId,
          tool,
          loadedAt,
        );
      }
    });
  }

  /** 记一次调用（LRU 的「最后一次调用」）；不在已加载集里的 tool 不动。 */
  touch(botId: string, tool: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_loaded_tools SET last_used_at = ? WHERE bot_id = ? AND tool = ?",
      isoTime(this.ctx.now()),
      botId,
      tool,
    );
  }
}
