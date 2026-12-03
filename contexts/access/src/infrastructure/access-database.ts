import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// access.sqlite 的打开与迁移，以及各仓储共用的令牌摘要、事务与会话写入。

export const SESSION_LIFETIME_SECONDS: number = 8 * 60 * 60;
/** 最近活跃时间的写入粒度：同一设备一分钟内的多次请求只写一次。 */
const ACTIVITY_RESOLUTION_MS = 60 * 1000;

/** 旧版本机配对加入的设备在 added_via 里的取值；启动时清理。 */
const LEGACY_ADDITION = "invite";

/** 旧库的 devices 只有 id：补上名称、类型、添加方式与时间、最近活跃、是否已确认。旧行视为已确认。 */
const DEVICE_COLUMNS = {
  name: "name TEXT",
  kind: "kind TEXT",
  added_via: `added_via TEXT NOT NULL DEFAULT '${LEGACY_ADDITION}'`,
  added_at: "added_at INTEGER",
  last_active_at: "last_active_at INTEGER",
  confirmed: "confirmed INTEGER NOT NULL DEFAULT 1",
} as const;

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * 撤销设备时要在同一事务里一并删除的、其他 context 按设备登记的行（例如推送登记）。
 * 那张表在同一状态目录的另一个 SQLite 文件里：AccessStore 以 `name` 附加该文件，
 * 撤销事务里执行 `DELETE FROM <name>.<table> WHERE <column> = 设备标识`（表还没建时跳过）。
 * 两个文件都是回滚日志模式，SQLite 用超级日志保证跨文件提交原子。
 */
export interface RevocationCascade {
  name: string;
  file: string;
  table: string;
  column: string;
}

const IDENTIFIER = /^[a-z_]+$/;

/** 状态目录里的访问库文件名（WAL、journal 等附属文件以它开头）。 */
export const ACCESS_DATABASE_FILE = "access.sqlite";

/** 打开（必要时创建并迁移）状态目录里的 access.sqlite，并附加撤销要联动的库。 */
export function openAccessDatabase(
  directory: string,
  cascades: readonly RevocationCascade[],
): DatabaseSync {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if ((statSync(directory).mode & 0o077) !== 0) {
    throw new Error("The Sigo state directory must be private (mode 0700).");
  }
  const db = new DatabaseSync(join(directory, ACCESS_DATABASE_FILE));
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id), expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS used_grants (jti TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS revoked_devices (id TEXT PRIMARY KEY, revoked_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS access_policy (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1), policy TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pending_approvals (
      device_id TEXT PRIMARY KEY, session_digest TEXT NOT NULL UNIQUE, name TEXT, kind TEXT,
      code TEXT NOT NULL, requested_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, denied_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS add_device_tickets (
      digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, redeemed_at INTEGER, device_id TEXT
    );
  `);
  for (const { name, table, column } of cascades) {
    if (![name, table, column].every((part) => IDENTIFIER.test(part)) || name === "main")
      throw new Error("Invalid revocation cascade.");
  }
  for (const { name, file } of cascades) {
    db.prepare(`ATTACH DATABASE ? AS ${name}`).run(join(directory, file));
  }
  const existing = new Set(
    db
      .prepare("PRAGMA table_info(devices)")
      .all()
      .map(({ name }) => name),
  );
  for (const [column, definition] of Object.entries(DEVICE_COLUMNS)) {
    if (!existing.has(column)) db.exec(`ALTER TABLE devices ADD COLUMN ${definition}`);
  }
  // 旧版本机配对留下的数据：配对表直接删；那样加入的设备，设备钥所在的本机直连入口已经不存在，
  // 连同会话一起清掉（之后它们经账号重新接入）。
  db.exec(`
    DROP TABLE IF EXISTS invites;
    DELETE FROM sessions WHERE device_id IN (SELECT id FROM devices WHERE added_via = '${LEGACY_ADDITION}');
    DELETE FROM devices WHERE added_via = '${LEGACY_ADDITION}';
  `);
  return db;
}

/** 在一个 IMMEDIATE 事务里执行；抛错时回滚。 */
export function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** 记下设备最近活跃时间，按分钟粒度写入。 */
export function touchDevice(db: DatabaseSync, deviceId: string): void {
  const now = Date.now();
  db.prepare(
    "UPDATE devices SET last_active_at = ? WHERE id = ? AND (last_active_at IS NULL OR last_active_at <= ?)",
  ).run(now, deviceId, now - ACTIVITY_RESOLUTION_MS);
}

/** 为受信设备建一条 AccessSession（顺手清掉过期会话）；设备不存在时返回 undefined。 */
export function createSession(db: DatabaseSync, deviceId: string): string | undefined {
  const session = newToken();
  const now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
  const inserted = db
    .prepare("INSERT INTO sessions SELECT ?, id, ? FROM devices WHERE id = ?")
    .run(digest(session), now + SESSION_LIFETIME_SECONDS * 1000, deviceId);
  if (inserted.changes !== 1) return undefined;
  touchDevice(db, deviceId);
  return session;
}
