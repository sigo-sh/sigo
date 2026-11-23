import { describe, expect, it } from "vitest";

import {
  configureLocalKeySetStorage,
  createLocalKeySetStore,
  type LocalKeySetStorage,
} from "../index";

function memoryStorage(): LocalKeySetStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

describe("createLocalKeySetStore", () => {
  it("通过注入的设备 storage 在重启后恢复 key 集合", async () => {
    const storage = memoryStorage();
    const first = createLocalKeySetStore("favorites-test");
    await configureLocalKeySetStorage(first, storage);

    first.getState().add("BTC");
    first.getState().add("BTC");
    first.getState().toggle("ETH");

    const restarted = createLocalKeySetStore("favorites-test");
    await configureLocalKeySetStorage(restarted, storage);

    expect(restarted.getState().keys).toEqual(["BTC", "ETH"]);
  });

  it("空 key 不进入持久化集合", async () => {
    const store = createLocalKeySetStore("favorites-empty-key-test");
    await configureLocalKeySetStorage(store, memoryStorage());

    store.getState().add("");

    expect(store.getState().keys).toEqual([]);
  });
});
