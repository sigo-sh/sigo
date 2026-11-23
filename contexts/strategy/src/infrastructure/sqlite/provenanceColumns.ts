import type { Provenance } from "../../domain/entities/strategy";

// 出处的三列（SIGLA-2187，迁移 v7）：`provenance_kind` / `bot_id` / `thread_id`。版本表与部署表同一种存法；旧行三列都是 NULL。

export interface ProvenanceRow {
  provenance_kind: Provenance["kind"] | null;
  bot_id: string | null;
  thread_id: string | null;
}

export function provenanceOf(row: ProvenanceRow): Provenance | null {
  if (row.provenance_kind === "user") return { kind: "user" };
  // 对话可为 NULL：调用方只给了 Bot（SIGLA-2188）
  if (row.provenance_kind === "bot" && row.bot_id !== null)
    return { kind: "bot", botId: row.bot_id, threadId: row.thread_id };
  return null;
}

/** 出处 → 三列的值（顺序 kind、bot_id、thread_id）。 */
export function provenanceValues(
  provenance: Provenance | null,
): [string | null, string | null, string | null] {
  if (provenance === null) return [null, null, null];
  return provenance.kind === "bot"
    ? ["bot", provenance.botId, provenance.threadId]
    : ["user", null, null];
}
