import { BOT_MIGRATIONS, OWNER_OUTBOX_MIGRATIONS } from "@sigla/bot/server";
import { CONNECTORS_MIGRATIONS } from "@sigla/connectors/server";
import type { MigrationSet } from "@sigla/do-sqlite";
import { EXECUTION_TARGET_MIGRATIONS } from "@sigla/execution-target/server";
import { MODEL_ACCESS_MIGRATIONS } from "@sigla/model-access/server";
import { ROUTINES_MIGRATIONS } from "@sigla/routines/server";
import { SKILLS_MIGRATIONS } from "@sigla/skills/server";

/**
 * 所有者 DO 的全部 schema 迁移集（ADR-0327 §4 / 规则四：`apps/bot` 是唯一组合根）。构造期依此顺序逐集迁；
 * 能力 context 搬出后各自的集在这里追加。
 */
export const OWNER_MIGRATION_SETS: readonly MigrationSet[] = [
  OWNER_OUTBOX_MIGRATIONS,
  BOT_MIGRATIONS,
  EXECUTION_TARGET_MIGRATIONS,
  MODEL_ACCESS_MIGRATIONS,
  SKILLS_MIGRATIONS,
  CONNECTORS_MIGRATIONS,
  ROUTINES_MIGRATIONS,
];
