import { createEngineOutboxMigrationSet } from "@sigo/bot-tooling";
import { createDecisionCardMigrationSet } from "@sigo/decision-protocol";
import type { NamespaceMigrationSet } from "@sigo/sqlite-store";

import { BOTS_NAMESPACE, BOTS_TABLE_PREFIX } from "../contract.ts";

const decisionMigrationSql =
  createDecisionCardMigrationSet({
    namespace: BOTS_NAMESPACE,
    prefix: BOTS_TABLE_PREFIX,
    version: 1,
  }).migrations[0]?.sql ?? "";

const outboxMigrationSql =
  createEngineOutboxMigrationSet({
    namespace: BOTS_NAMESPACE,
    prefix: BOTS_TABLE_PREFIX,
    version: 1,
  }).migrations[0]?.sql ?? "";

/**
 * Forward-only SQLite migrations for the `@sigo/bots` bounded context inside `bots.sqlite` (ADR-0031).
 * Every table and index uses the required `bot_` prefix enforced by `@sigo/sqlite-store`.
 */
export const BOT_MIGRATIONS: NamespaceMigrationSet = {
  namespace: BOTS_NAMESPACE,
  prefix: BOTS_TABLE_PREFIX,
  migrations: [
    {
      version: 1,
      name: "create_bot_core_tables",
      sql: `
        CREATE TABLE bot_bots (
          id TEXT PRIMARY KEY,
          environment_id TEXT NOT NULL,
          name TEXT NOT NULL,
          preset TEXT NOT NULL,
          avatar_seed INTEGER NOT NULL,
          avatar_tone INTEGER NOT NULL,
          responsibility TEXT NOT NULL,
          runtime TEXT NOT NULL,
          agent_driver TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          last_activity_at INTEGER NOT NULL,
          last_message_preview TEXT NOT NULL,
          last_message_seq INTEGER NOT NULL DEFAULT 0,
          read_seq INTEGER NOT NULL DEFAULT 0,
          needs_you_count INTEGER NOT NULL DEFAULT 0,
          in_progress_count INTEGER NOT NULL DEFAULT 0,
          paused_at INTEGER,
          soul_updated_at INTEGER NOT NULL,
          soul_updated_by TEXT NOT NULL,
          memory_updated_at INTEGER NOT NULL,
          memory_updated_by TEXT NOT NULL,
          memory_note_count INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX bot_bots_activity_idx
          ON bot_bots (last_activity_at DESC, created_at DESC);

        CREATE TABLE bot_conversation_items (
          bot_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          id TEXT NOT NULL,
          kind TEXT NOT NULL,
          turn_id TEXT,
          payload_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (bot_id, seq),
          FOREIGN KEY (bot_id) REFERENCES bot_bots(id) ON DELETE CASCADE
        );

        CREATE INDEX bot_conversation_items_turn_idx
          ON bot_conversation_items (bot_id, turn_id);

        CREATE TABLE bot_turns (
          id TEXT PRIMARY KEY,
          bot_id TEXT NOT NULL,
          operation_id TEXT NOT NULL UNIQUE,
          kind TEXT NOT NULL,
          status TEXT NOT NULL,
          tainted INTEGER NOT NULL DEFAULT 0,
          started_at INTEGER NOT NULL,
          finished_at INTEGER,
          steering_count INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (bot_id) REFERENCES bot_bots(id) ON DELETE CASCADE
        );

        CREATE INDEX bot_turns_bot_status_idx
          ON bot_turns (bot_id, status, started_at DESC);

        CREATE TABLE bot_tool_idempotency (
          bot_id TEXT NOT NULL,
          pi_tool_call_id TEXT NOT NULL,
          tool_name TEXT NOT NULL,
          status TEXT NOT NULL,
          result_json TEXT,
          task_id TEXT,
          signal_key TEXT,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (bot_id, pi_tool_call_id),
          FOREIGN KEY (bot_id) REFERENCES bot_bots(id) ON DELETE CASCADE
        );

        CREATE TABLE bot_compaction_mirror (
          bot_id TEXT PRIMARY KEY,
          compaction_epoch INTEGER NOT NULL,
          summary TEXT NOT NULL,
          constraints_json TEXT NOT NULL,
          compacted_through_seq INTEGER,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (bot_id) REFERENCES bot_bots(id) ON DELETE CASCADE
        );

        ${decisionMigrationSql}

        ${outboxMigrationSql}
      `,
    },
  ],
};
