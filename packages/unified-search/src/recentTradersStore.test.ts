import { describe, expect, it, vi } from "vitest";

import { createRecentTradersStore, type RecentTradersStorage } from "./recentTradersStore";

const ADDRESS = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";

function memoryStorage(initial: string | null = null) {
  let raw = initial;
  let onChange: ((raw: string | null) => void) | null = null;
  const storage: RecentTradersStorage = {
    read: () => raw,
    write: (next) => {
      raw = next;
    },
    remove: () => {
      raw = null;
    },
    watch: (cb) => {
      onChange = cb;
      return () => {
        onChange = null;
      };
    },
  };
  return { storage, raw: () => raw, external: (next: string | null) => onChange?.(next) };
}

const entry = (
  over: Partial<Parameters<ReturnType<typeof createRecentTradersStore>["record"]>[0]> = {},
) => ({
  userId: null,
  address: ADDRESS,
  username: null,
  displayName: null,
  leaderboardName: "Whale Fund",
  avatar: null,
  ...over,
});

describe("createRecentTradersStore", () => {
  it("记录写回存储，同地址去重并升级身份", async () => {
    const mem = memoryStorage();
    const store = createRecentTradersStore(mem.storage);
    await store.record(entry());
    await store.record(entry({ userId: "u1", username: "leo", displayName: "Leo" }));
    const list = store.getSnapshot();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ userId: "u1", address: ADDRESS });
    expect(JSON.parse(mem.raw() ?? "[]")).toHaveLength(1);
  });

  it("订阅触发水合，读盘内容进快照并通知", async () => {
    const seed = memoryStorage();
    await createRecentTradersStore(seed.storage).record(entry());
    const mem = memoryStorage(seed.raw());
    const store = createRecentTradersStore(mem.storage);
    const listener = vi.fn();
    store.subscribe(listener);
    await vi.waitFor(() => expect(store.getSnapshot()).toHaveLength(1));
    expect(listener).toHaveBeenCalled();
  });

  it("clear 清空快照并删存储", async () => {
    const mem = memoryStorage();
    const store = createRecentTradersStore(mem.storage);
    await store.record(entry());
    await store.clear();
    expect(store.getSnapshot()).toEqual([]);
    expect(mem.raw()).toBeNull();
  });

  it("外部变更（多标签页）同步进快照", async () => {
    const mem = memoryStorage();
    const store = createRecentTradersStore(mem.storage);
    const listener = vi.fn();
    store.subscribe(listener);
    mem.external(null);
    expect(store.getSnapshot()).toEqual([]);
    expect(listener).toHaveBeenCalled();
  });

  it("读盘抛错按空列表处理，写失败不抛", async () => {
    const store = createRecentTradersStore({
      read: () => {
        throw new Error("denied");
      },
      write: () => {
        throw new Error("full");
      },
      remove: () => undefined,
    });
    await expect(store.record(entry())).resolves.toBeUndefined();
    expect(store.getSnapshot()).toHaveLength(1);
  });
});
