import { afterEach, describe, expect, it, vi } from "vitest";

import { configureKvStoreConnection, KV_STORE_BUSY_TIMEOUT_MS } from "./kvStore";

function fakeConnection(journalMode: string | null) {
  return {
    execSync: vi.fn<(source: string) => void>(),
    getFirstSync: vi.fn((_source: string) =>
      journalMode === null ? null : { journal_mode: journalMode },
    ),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  vi.doUnmock("expo-sqlite");
});

describe("configureKvStoreConnection", () => {
  it("在同一条连接上设 busy_timeout 并切 WAL", () => {
    const db = fakeConnection("wal");

    const mode = configureKvStoreConnection(db as never);

    expect(db.execSync).toHaveBeenCalledWith(`PRAGMA busy_timeout = ${KV_STORE_BUSY_TIMEOUT_MS};`);
    expect(db.getFirstSync).toHaveBeenCalledWith("PRAGMA journal_mode = WAL;");
    expect(mode).toBe("wal");
  });

  it("切 WAL 没生效（SQLite 不抛、只回原模式）时告警并如实返回", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const db = fakeConnection("delete");

    expect(configureKvStoreConnection(db as never)).toBe("delete");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("journal_mode stayed delete"));
  });
});

describe("模块求值", () => {
  it("开库失败不外抛：kv-store 退回默认配置照常可用", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.doMock("expo-sqlite", () => ({
      openDatabaseSync: () => {
        throw new Error("boom");
      },
    }));

    const mod = await import("./kvStore");

    expect(mod.kvStoreConnection).toBeNull();
    expect(mod.kvStore).toBeDefined();
    expect(error).toHaveBeenCalledWith(
      "[kv-store] connection setup failed; using defaults:",
      expect.any(Error),
    );
  });

  it("用 kv-store 默认实例的库名打开，命中原生连接缓存里的同一条连接", async () => {
    const openDatabaseSync = vi.fn(() => fakeConnection("wal"));
    vi.doMock("expo-sqlite", () => ({ openDatabaseSync }));

    await import("./kvStore");

    // 只传库名、不传 options：与 kv-store 内部 `openDatabaseSync(name)` 同参，缓存才会命中。
    expect(openDatabaseSync).toHaveBeenCalledWith("ExpoSQLiteStorage");
  });
});
