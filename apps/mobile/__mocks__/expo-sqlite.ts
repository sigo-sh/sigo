/**
 * `expo-sqlite` 主入口的测试替身（SIGLA-816）——由 `vitest.config.ts` 的 alias 无条件装上。
 *
 * 真身与 `expo-sqlite/kv-store` 同属「缺扩展名」那一类（`build/index.js` 写 `from './SQLiteDatabase'`），
 * 裸 import 在 vitest 下直接抛。全壳只有 `platform/storage/kvStore.ts` 一处 import 它（ESLint 单门闸），
 * 用来给 kv-store 那条连接设 PRAGMA；这里只铺它用到的 `openDatabaseSync`，PRAGMA 一律当成功。
 * 要断言 PRAGMA 的用例直接测 `configureKvStoreConnection`（收注入的连接），不靠这份替身。
 */
export function openDatabaseSync(_databaseName: string) {
  return {
    execSync(_source: string): void {},
    getFirstSync<T>(_source: string): T | null {
      return { journal_mode: "wal" } as T;
    },
  };
}

export type SQLiteDatabase = ReturnType<typeof openDatabaseSync>;
