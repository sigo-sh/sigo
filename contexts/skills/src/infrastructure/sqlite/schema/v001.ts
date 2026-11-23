/**
 * skills 命名空间 v1（SIG-142，ADR-0327 §4）：Skill 库（所有者 skill 与官方引用条目、版本、内容寻址正文、版本文件清单、线程副本索引、可见范围、
 * 官方预置记录）+ 库级设置。表 / 索引一律 `skill_` 前缀；由 bot 命名空间 v6 删掉的 `bot_skill*` 旧表迁来（无存量用户，不搬数据）。
 * 与核心的外键（`bot_bots`）改为应用层约束：删 bot 的联动由 `SkillRepository.removeBotFromScopes` 做（同事务清范围与线程副本索引）。
 * 🔒 已发布版本只增不改。
 */
export const SKILLS_SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE skill_entries (
  skill_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('owned', 'official')),
  official_key TEXT CHECK (official_key IS NULL OR length(official_key) BETWEEN 1 AND 64),
  name TEXT COLLATE NOCASE UNIQUE CHECK (name IS NULL OR length(name) BETWEEN 1 AND 64),
  current_version INTEGER CHECK (current_version IS NULL OR current_version >= 1),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  invocation TEXT NOT NULL DEFAULT 'model_and_owner' CHECK (invocation IN ('model_and_owner', 'owner_only')),
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
  catalog_description TEXT CHECK (catalog_description IS NULL OR length(catalog_description) BETWEEN 1 AND 1024),
  catalog_description_by_owner INTEGER NOT NULL DEFAULT 0 CHECK (catalog_description_by_owner IN (0, 1)),
  scope_mode TEXT NOT NULL DEFAULT 'all_bots' CHECK (scope_mode IN ('all_bots', 'bots')),
  last_loaded_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((kind = 'owned') = (name IS NOT NULL)),
  CHECK ((kind = 'official') = (official_key IS NOT NULL)),
  CHECK (kind = 'official' OR current_version IS NOT NULL)
)`,
  `CREATE UNIQUE INDEX skill_entries_official_key ON skill_entries (official_key) WHERE official_key IS NOT NULL`,
  `CREATE TABLE skill_versions (
  skill_id TEXT NOT NULL REFERENCES skill_entries(skill_id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  parent_version INTEGER CHECK (parent_version IS NULL OR parent_version >= 1),
  origin TEXT NOT NULL CHECK (origin IN ('owner_edit', 'import', 'bot_write', 'copy_official', 'restore', 'cascade_revoke')),
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('owner', 'bot')),
  actor_bot_id TEXT,
  actor_bot_name TEXT,
  actor_run_id TEXT,
  actor_thread_id TEXT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
  title TEXT CHECK (title IS NULL OR length(title) BETWEEN 1 AND 60),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 1024),
  content_hash TEXT NOT NULL CHECK (length(content_hash) = 64),
  content_chars INTEGER NOT NULL CHECK (content_chars >= 0),
  content_pruned INTEGER NOT NULL DEFAULT 0 CHECK (content_pruned IN (0, 1)),
  taint_sources_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(taint_sources_json)),
  derived_from_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(derived_from_json)),
  restored_from INTEGER,
  change_note TEXT CHECK (change_note IS NULL OR length(change_note) <= 280),
  created_at TEXT NOT NULL, required_connections_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(required_connections_json)), scan_json TEXT CHECK (scan_json IS NULL OR json_valid(scan_json)), passthrough_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(passthrough_json)), revocation_id TEXT,
  PRIMARY KEY (skill_id, version),
  CHECK ((actor_kind = 'bot') = (actor_bot_id IS NOT NULL)),
  CHECK ((origin = 'restore') = (restored_from IS NOT NULL))
)`,
  `CREATE TABLE skill_blobs (
  hash TEXT PRIMARY KEY CHECK (length(hash) = 64),
  text TEXT NOT NULL,
  chars INTEGER NOT NULL CHECK (chars >= 0),
  bytes INTEGER NOT NULL CHECK (bytes >= 0)
)`,
  `CREATE TABLE skill_version_files (
  skill_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 200),
  blob_hash TEXT NOT NULL REFERENCES skill_blobs(hash),
  PRIMARY KEY (skill_id, version, path),
  FOREIGN KEY (skill_id, version) REFERENCES skill_versions(skill_id, version) ON DELETE CASCADE
)`,
  `CREATE INDEX skill_version_files_blob ON skill_version_files (blob_hash)`,
  `CREATE TABLE skill_thread_refs (
  skill_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('read', 'mention', 'preload')),
  PRIMARY KEY (skill_id, bot_id, message_id, kind)
)`,
  `CREATE INDEX skill_thread_refs_bot ON skill_thread_refs (bot_id)`,
  `CREATE TABLE skill_bot_scopes (
  skill_id TEXT NOT NULL REFERENCES skill_entries(skill_id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL,
  PRIMARY KEY (skill_id, bot_id)
)`,
  `CREATE INDEX skill_bot_scopes_bot ON skill_bot_scopes (bot_id)`,
  `CREATE INDEX skill_versions_bot_write ON skill_versions (created_at) WHERE origin = 'bot_write'`,
  `CREATE TABLE skill_official_preinstalls (
  official_key TEXT PRIMARY KEY CHECK (length(official_key) BETWEEN 1 AND 64),
  outcome TEXT NOT NULL CHECK (outcome IN ('added', 'name_in_use')),
  at TEXT NOT NULL
)`,
  `CREATE TABLE skill_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  bot_writes INTEGER NOT NULL DEFAULT 1 CHECK (bot_writes IN (0, 1))
)`,
];
