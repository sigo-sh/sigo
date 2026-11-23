// Mobile 壳本地 KV 的唯一入口（ADR-0125；连接配置 SIGLA-816）。
//
// 底座仍是 `expo-sqlite/kv-store` 的默认实例。它的连接不对外暴露，自己也不设任何 PRAGMA：
// 默认是 rollback journal、busy_timeout = 0。这种配置下，只要同一个库文件上还有第二条连接
// 拿着锁，写操作会立刻失败，报 `SQLiteErrorException: Error code 5: database is locked`，
// 不会等待。第二条连接有两个已知来源：
// - kv-store 的 `withExclusiveTransactionAsync` 每次都会新开一条连接；
// - JS reload 时，原生模块的 `willDestroy` 关库失败会吞掉错误，旧连接因此泄漏。
//
// expo-sqlite 按「库路径 + 打开参数」缓存原生连接：`useNewConnection` 默认是 false，所以同名
// 同参数的库只会打开一条连接。这里在任何 kv 读写之前，用默认参数打开同一个库，这条连接也就是
// kv-store 后面会复用的那条，然后在上面设置：
// - `journal_mode = WAL`：读写不再互相阻塞，同一时刻只剩写和写会冲突。这个模式写进库文件，
//   之后打开的连接都会沿用；
// - `busy_timeout`：遇到锁先等，等不到才报错。这个设置只对当前连接生效，所以每个 JS runtime
//   启动时都要再设一次。
// 从本模块 import，等于保证配置先于第一次读写完成；所以全壳只能从这里拿 kvStore，ESLint 会拦住
// 直接 import `expo-sqlite/kv-store` 的写法。
import { openDatabaseSync, type SQLiteDatabase } from "expo-sqlite";
import { Storage } from "expo-sqlite/kv-store";

/** `expo-sqlite/kv-store` 默认实例的库名（包内 `new SQLiteStorage('ExpoSQLiteStorage')`）。 */
export const KV_STORE_DATABASE_NAME = "ExpoSQLiteStorage";

/**
 * 遇到锁时的最长等待。异步读写跑在原生队列上，等待不会占用 JS 线程；同步 API 只有两处在用
 * （见 AGENTS.md），而且 WAL 下读不需要等锁。3s 足够覆盖冷启时各模块集中写盘的高峰，
 * 等满仍拿不到锁，说明有连接长期占着锁，这时报错比继续等更有用。
 */
export const KV_STORE_BUSY_TIMEOUT_MS = 3000;

type KvConnection = Pick<SQLiteDatabase, "execSync" | "getFirstSync">;

/** 配置这条连接；返回生效后的 journal mode（切 WAL 失败时 SQLite 不报错，只返回原模式）。 */
export function configureKvStoreConnection(db: KvConnection): string | null {
  db.execSync(`PRAGMA busy_timeout = ${KV_STORE_BUSY_TIMEOUT_MS};`);
  const row = db.getFirstSync<{ journal_mode: string }>("PRAGMA journal_mode = WAL;");
  const mode = row?.journal_mode ?? null;
  if (mode !== "wal") {
    console.warn(`[kv-store] journal_mode stayed ${String(mode)}; concurrent writes may lock`);
  }
  return mode;
}

function openConfiguredConnection(): KvConnection | null {
  try {
    const db = openDatabaseSync(KV_STORE_DATABASE_NAME);
    configureKvStoreConnection(db);
    return db;
  } catch (error) {
    // 配置失败不影响读写：kv-store 照常用默认配置开库，只是退回原来的并发行为。
    console.error("[kv-store] connection setup failed; using defaults:", error);
    return null;
  }
}

// 模块级持有：这条连接一直不关，避免引用计数归零后原生连接被关掉、kv-store 再开一条没配置过的新连接。
export const kvStoreConnection = openConfiguredConnection();

export { Storage as kvStore };
