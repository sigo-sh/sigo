import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

// 状态目录的单实例锁。用 SQLite（WAL）的写锁做互斥：持有者整段运行期间开着一个写事务，
// 进程退出或崩溃时由操作系统释放，不靠进程号判断残留。WAL 下读不受写锁阻塞，
// 所以拿不到锁的一方仍能读到持有者已提交的记录。

/** 谁在托管 Companion；Companion 只记录，不按它改变行为。 */
export type CompanionHostKind = "desktop" | "cli";

/** 锁的持有者。`startedAt` 为毫秒时间戳。 */
export interface CompanionHolder {
  host: CompanionHostKind;
  pid: number;
  startedAt: number;
}

export interface InstanceLock {
  /** 删除持有者记录并释放锁；可重复调用。 */
  release(): void;
}

const LOCK_FILE = "companion.lock";
const ATTEMPTS = 40;
const RETRY_MS = 50;

type Attempt =
  | { kind: "acquired"; lock: InstanceLock }
  | { kind: "held"; holder: CompanionHolder }
  | { kind: "retry" };

function isHostKind(value: unknown): value is CompanionHostKind {
  return value === "desktop" || value === "cli";
}

/** 读回持有者记录；行缺失或字段不合法时返回 undefined。 */
function readHolder(database: DatabaseSync): (CompanionHolder & { attempt: string }) | undefined {
  try {
    const row = database
      .prepare("SELECT host, pid, started_at, attempt FROM holder WHERE singleton = 1")
      .get();
    if (!row) return;
    const { host, pid, started_at: startedAt, attempt } = row;
    if (
      !isHostKind(host) ||
      typeof pid !== "number" ||
      !Number.isInteger(pid) ||
      pid <= 0 ||
      typeof startedAt !== "number" ||
      typeof attempt !== "string"
    )
      return;
    return { host, pid, startedAt, attempt };
  } catch {
    // 表还没建好或恰逢 WAL 恢复：按「暂时读不到」处理，由调用方重试。
    return;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    // EPERM：进程存在，只是属于别的用户。
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

function isBusy(error: unknown): boolean {
  return (
    error instanceof Error &&
    "errcode" in error &&
    typeof error.errcode === "number" &&
    // SQLITE_BUSY、SQLITE_LOCKED 及其扩展码。
    ((error.errcode & 0xff) === 5 || (error.errcode & 0xff) === 6)
  );
}

function open(stateDirectory: string): DatabaseSync {
  const database = new DatabaseSync(join(stateDirectory, LOCK_FILE));
  database.exec("PRAGMA busy_timeout = 0");
  return database;
}

/**
 * 拿不到写锁时读持有者。刚抢到锁的一方可能还没提交自己的记录，此时读到的是上一任
 * （已不在的进程）或自己这次尝试写下的记录，都要等一会儿再读。
 */
function heldBy(database: DatabaseSync, ownAttempt?: string): Attempt {
  const holder = readHolder(database);
  if (!holder || holder.attempt === ownAttempt || !isAlive(holder.pid)) return { kind: "retry" };
  return {
    kind: "held",
    holder: { host: holder.host, pid: holder.pid, startedAt: holder.startedAt },
  };
}

function tryAcquire(database: DatabaseSync, host: CompanionHostKind): Attempt {
  try {
    database.exec("PRAGMA journal_mode = WAL");
    database.exec("BEGIN IMMEDIATE");
  } catch (error: unknown) {
    if (isBusy(error)) return heldBy(database);
    throw error;
  }
  const attempt = randomUUID();
  database.exec(`
    CREATE TABLE IF NOT EXISTS holder (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      host TEXT NOT NULL, pid INTEGER NOT NULL, started_at INTEGER NOT NULL, attempt TEXT NOT NULL
    )
  `);
  database
    .prepare("INSERT OR REPLACE INTO holder VALUES (1, ?, ?, ?, ?)")
    .run(host, process.pid, Date.now(), attempt);
  // 先提交记录让别人读得到，再重新取写锁并一直持有；中间被别人抢走就按对方持有处理。
  database.exec("COMMIT");
  try {
    database.exec("BEGIN IMMEDIATE");
  } catch (error: unknown) {
    if (isBusy(error)) return heldBy(database, attempt);
    throw error;
  }
  let released = false;
  return {
    kind: "acquired",
    lock: {
      release() {
        if (released) return;
        released = true;
        database.prepare("DELETE FROM holder WHERE attempt = ?").run(attempt);
        database.exec("COMMIT");
        database.close();
      },
    },
  };
}

/** 对状态目录取单实例锁；已有活着的持有者时返回它。状态目录须已存在。 */
export async function acquireInstanceLock(
  stateDirectory: string,
  host: CompanionHostKind,
): Promise<{ kind: "acquired"; lock: InstanceLock } | { kind: "held"; holder: CompanionHolder }> {
  const database = open(stateDirectory);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    let result: Attempt;
    try {
      result = tryAcquire(database, host);
    } catch (error: unknown) {
      database.close();
      throw error;
    }
    if (result.kind === "acquired") return result;
    if (result.kind === "held") {
      database.close();
      return result;
    }
    await sleep(RETRY_MS);
  }
  database.close();
  throw new Error("The Companion instance lock is busy but its holder is unknown.");
}

/** 当前持有者；没有 Companion 在运行时返回 undefined。只读，不占锁。 */
export async function readInstanceHolder(
  stateDirectory: string,
): Promise<CompanionHolder | undefined> {
  if (!existsSync(join(stateDirectory, LOCK_FILE))) return;
  const database = open(stateDirectory);
  try {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      try {
        database.exec("BEGIN IMMEDIATE");
        database.exec("ROLLBACK");
        return;
      } catch (error: unknown) {
        if (!isBusy(error)) throw error;
      }
      const result = heldBy(database);
      if (result.kind === "held") return result.holder;
      await sleep(RETRY_MS);
    }
    throw new Error("The Companion instance lock is busy but its holder is unknown.");
  } finally {
    database.close();
  }
}
