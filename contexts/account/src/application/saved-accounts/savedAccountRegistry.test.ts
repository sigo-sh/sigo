// 已保存账户注册表整机测试（ADR-0173 主接缝）：存储 port 用内存假件，domain 规则真跑。
// 只断言对外可观察行为——活跃账户、列表内容与顺序、命令结果、落盘内容、订阅通知。
import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { AccountSource } from "../../domain/saved-accounts/accountSource";
import {
  activeSavedAccount,
  SAVED_ACCOUNT_LIMIT,
  SAVED_ACCOUNT_NICKNAME_MAX_LENGTH,
  type SavedAccounts,
} from "../../domain/saved-accounts/savedAccount";
import { createSavedAccountRegistry, type SavedAccountStore } from "./savedAccountRegistry";

function address(n: number): Address {
  return `0x${n.toString(16).padStart(40, "0")}` as Address;
}

const IMPORTED: AccountSource = { kind: "importedKey", vaultId: address(0xf0) };
const SEED: AccountSource = { kind: "localSeed", vaultId: address(0xf1), index: 0 };

function memoryStore(seed?: SavedAccounts) {
  let persisted = seed;
  const store: SavedAccountStore & { persisted: () => SavedAccounts | undefined } = {
    load: () => persisted,
    save: (state) => {
      persisted = state;
    },
    persisted: () => persisted,
  };
  return store;
}

function clock(start = 1_000) {
  let t = start;
  return { now: () => t, tick: (ms = 1) => (t += ms) };
}

describe("savedAccountRegistry", () => {
  it("空存储 ⇒ 未登录（列表空、无活跃账户）", () => {
    const registry = createSavedAccountRegistry({ store: memoryStore() });
    expect(registry.snapshot()).toEqual({ accounts: [], activeAddress: undefined });
  });

  it("添加即写入：新地址加入并成为活跃账户，落盘", () => {
    const store = memoryStore();
    const time = clock();
    const registry = createSavedAccountRegistry({ store, now: time.now });

    expect(registry.add({ address: address(1), source: IMPORTED })).toBe("added");

    const active = activeSavedAccount(registry.snapshot());
    expect(active).toEqual({
      address: address(1),
      source: IMPORTED,
      nickname: "Imported Account 1",
      addedAt: 1_000,
      lastUsedAt: 1_000,
      hidden: false,
    });
    expect(store.persisted()).toEqual(registry.snapshot());
  });

  it("冷启恢复：新注册表从存储同步读回上次的活跃账户", () => {
    const store = memoryStore();
    createSavedAccountRegistry({ store }).add({ address: address(1), source: SEED });

    const coldStart = createSavedAccountRegistry({ store });

    expect(coldStart.snapshot().activeAddress).toBe(address(1));
    expect(activeSavedAccount(coldStart.snapshot())?.source).toEqual(SEED);
  });

  it("按地址去重：已在列表的地址不新增，只切为活跃并刷新最近使用", () => {
    const time = clock();
    const registry = createSavedAccountRegistry({ store: memoryStore(), now: time.now });
    registry.add({ address: address(1), source: IMPORTED });
    time.tick();
    registry.add({ address: address(2), source: SEED });
    time.tick();

    expect(registry.add({ address: address(1), source: IMPORTED })).toBe("existing");

    const state = registry.snapshot();
    expect(state.accounts.map((a) => a.address)).toEqual([address(1), address(2)]);
    expect(state.activeAddress).toBe(address(1));
    expect(activeSavedAccount(state)?.addedAt).toBe(1_000);
    expect(activeSavedAccount(state)?.lastUsedAt).toBe(1_002);
  });

  it("重复添加同一活跃账户且来源未变 ⇒ 不落盘、不通知", () => {
    const store = memoryStore();
    const time = clock();
    const registry = createSavedAccountRegistry({ store, now: time.now });
    registry.add({ address: address(1), source: IMPORTED });
    const before = registry.snapshot();
    const save = vi.spyOn(store, "save");
    const listener = vi.fn();
    registry.subscribe(listener);
    time.tick();

    registry.add({ address: address(1), source: IMPORTED });

    expect(registry.snapshot()).toBe(before);
    expect(save).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it("同一地址换了来源（助记词 → 导入私钥）⇒ 以新的为准", () => {
    const registry = createSavedAccountRegistry({ store: memoryStore() });
    registry.add({ address: address(1), source: SEED });
    registry.add({ address: address(1), source: IMPORTED });

    expect(activeSavedAccount(registry.snapshot())?.source).toEqual(IMPORTED);
  });

  it(`上限 ${SAVED_ACCOUNT_LIMIT}：满了拒绝新地址、状态不变；已在列表的地址仍可进入`, () => {
    const registry = createSavedAccountRegistry({ store: memoryStore() });
    for (let i = 1; i <= SAVED_ACCOUNT_LIMIT; i += 1) {
      registry.add({ address: address(i), source: IMPORTED });
    }
    const full = registry.snapshot();

    expect(registry.add({ address: address(99), source: IMPORTED })).toBe("limitReached");
    expect(registry.snapshot()).toBe(full);
    expect(registry.add({ address: address(3), source: IMPORTED })).toBe("existing");
    expect(registry.snapshot().activeAddress).toBe(address(3));
  });

  it("总上限是 50（ADR-0181）：超过旧的 10 条仍可继续添加，第 51 条才被拒", () => {
    const registry = createSavedAccountRegistry({ store: memoryStore() });
    for (let i = 1; i <= 50; i += 1) {
      expect(registry.add({ address: address(i), source: IMPORTED })).toBe("added");
    }

    expect(registry.snapshot().accounts).toHaveLength(50);
    expect(registry.add({ address: address(51), source: IMPORTED })).toBe("limitReached");
    expect(SAVED_ACCOUNT_LIMIT).toBe(50);
  });

  it("删除活跃账户 ⇒ 落到最近使用的另一个", () => {
    const time = clock();
    const registry = createSavedAccountRegistry({ store: memoryStore(), now: time.now });
    registry.add({ address: address(1), source: IMPORTED });
    time.tick();
    registry.add({ address: address(2), source: IMPORTED });
    time.tick();
    registry.add({ address: address(3), source: IMPORTED });
    time.tick();
    registry.add({ address: address(1), source: IMPORTED }); // 1 最近使用 → 再切到 3
    time.tick();
    registry.add({ address: address(3), source: IMPORTED });

    registry.removeMany([address(3)]);

    expect(registry.snapshot().activeAddress).toBe(address(1));
    expect(registry.snapshot().accounts.map((a) => a.address)).toEqual([address(1), address(2)]);
  });

  it("removeMany：活跃账户在批里 ⇒ 指针一步落到存活账户，不经过同批兄弟；一次提交一次落盘", () => {
    const time = clock();
    const store = memoryStore();
    const registry = createSavedAccountRegistry({ store, now: time.now });
    registry.add({ address: address(1), source: IMPORTED });
    time.tick();
    registry.add({ address: address(2), source: IMPORTED });
    time.tick();
    registry.add({ address: address(3), source: IMPORTED });
    time.tick();
    registry.add({ address: address(2), source: IMPORTED });
    time.tick();
    registry.add({ address: address(1), source: IMPORTED }); // 活跃 1；2 最近使用过，3 次之
    const seen: Array<Address | undefined> = [];
    registry.subscribe(() => seen.push(registry.snapshot().activeAddress));

    registry.removeMany([address(1), address(2)]);

    expect(seen).toEqual([address(3)]);
    expect(registry.snapshot().accounts.map((a) => a.address)).toEqual([address(3)]);
  });

  it("removeMany：全部移除 ⇒ 列表空、无活跃指针；批里没有任何已存地址 ⇒ 不通知", () => {
    const registry = createSavedAccountRegistry({ store: memoryStore() });
    registry.add({ address: address(1), source: IMPORTED });
    registry.add({ address: address(2), source: SEED });
    let notified = 0;
    registry.subscribe(() => (notified += 1));

    registry.removeMany([address(9)]);
    expect(notified).toBe(0);

    registry.removeMany([address(1), address(2)]);
    expect(registry.snapshot()).toEqual({ accounts: [], activeAddress: undefined });
    expect(notified).toBe(1);
  });

  it("删除非活跃账户不动活跃账户", () => {
    const registry = createSavedAccountRegistry({ store: memoryStore() });
    registry.add({ address: address(1), source: IMPORTED });
    registry.add({ address: address(2), source: SEED });

    registry.removeMany([address(1)]);

    expect(registry.snapshot().activeAddress).toBe(address(2));
  });

  it("删除最后一个 ⇒ 列表空 = 未登录，且落盘为空", () => {
    const store = memoryStore();
    const registry = createSavedAccountRegistry({ store });
    registry.add({ address: address(1), source: IMPORTED });

    registry.removeMany([address(1)]);

    expect(registry.snapshot()).toEqual({ accounts: [], activeAddress: undefined });
    expect(createSavedAccountRegistry({ store }).snapshot().activeAddress).toBeUndefined();
  });

  it("冷启读回违反不变量的数据（重复地址 / 活跃指针悬空）⇒ 修回去重并落到最近使用者", () => {
    const account = (n: number, lastUsedAt: number) => ({
      address: address(n),
      source: IMPORTED,
      nickname: undefined,
      addedAt: 0,
      lastUsedAt,
      hidden: false,
    });
    const registry = createSavedAccountRegistry({
      store: memoryStore({
        accounts: [account(1, 5), account(2, 9), account(1, 7)],
        activeAddress: address(42),
      }),
    });

    expect(registry.snapshot().accounts.map((a) => a.address)).toEqual([address(1), address(2)]);
    expect(registry.snapshot().activeAddress).toBe(address(2));
  });

  describe("rename：本机昵称（SIGLA-1439）", () => {
    it("给任一已保存账户起昵称：去首尾空白后写入、落盘、通知；活跃指针与时间戳不动", () => {
      const store = memoryStore();
      const time = clock();
      const registry = createSavedAccountRegistry({ store, now: time.now });
      registry.add({ address: address(1), source: IMPORTED });
      time.tick();
      registry.add({ address: address(2), source: SEED });
      const listener = vi.fn();
      registry.subscribe(listener);
      const before = registry.snapshot();

      registry.rename(address(1), "  Main  ");

      const renamed = registry.snapshot().accounts.find((a) => a.address === address(1));
      const original = before.accounts.find((a) => a.address === address(1));
      expect(renamed).toEqual({ ...original, nickname: "Main" });
      expect(registry.snapshot().activeAddress).toBe(address(2));
      expect(store.persisted()).toEqual(registry.snapshot());
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it("清空（含全空白）⇒ 回落为未起名（显示名回落默认）", () => {
      const registry = createSavedAccountRegistry({ store: memoryStore() });
      registry.add({ address: address(1), source: IMPORTED });
      registry.rename(address(1), "Main");

      registry.rename(address(1), "   ");

      expect(activeSavedAccount(registry.snapshot())?.nickname).toBeUndefined();
    });

    it("超长昵称按字符截到上限（不劈开 emoji 等代理对）", () => {
      const registry = createSavedAccountRegistry({ store: memoryStore() });
      registry.add({ address: address(1), source: IMPORTED });

      registry.rename(address(1), `${"a".repeat(SAVED_ACCOUNT_NICKNAME_MAX_LENGTH - 1)}🐳🐳`);

      const nickname = activeSavedAccount(registry.snapshot())?.nickname;
      expect(Array.from(nickname ?? "")).toHaveLength(SAVED_ACCOUNT_NICKNAME_MAX_LENGTH);
      expect(nickname?.endsWith("🐳")).toBe(true);
    });

    it("昵称未变 / 地址不在列表 ⇒ 不落盘、不通知", () => {
      const store = memoryStore();
      const registry = createSavedAccountRegistry({ store });
      registry.add({ address: address(1), source: IMPORTED });
      registry.rename(address(1), "Main");
      const save = vi.spyOn(store, "save");
      const listener = vi.fn();
      registry.subscribe(listener);
      const before = registry.snapshot();

      registry.rename(address(1), " Main ");
      registry.rename(address(42), "Ghost");

      expect(registry.snapshot()).toBe(before);
      expect(save).not.toHaveBeenCalled();
      expect(listener).not.toHaveBeenCalled();
    });

    it("昵称跨重新添加保留（重复地址再添加不抹昵称）", () => {
      const registry = createSavedAccountRegistry({ store: memoryStore() });
      registry.add({ address: address(1), source: IMPORTED });
      registry.rename(address(1), "Main");
      registry.add({ address: address(2), source: SEED });

      registry.add({ address: address(1), source: IMPORTED });

      expect(activeSavedAccount(registry.snapshot())?.nickname).toBe("Main");
    });
  });

  it("存储读抛错 ⇒ 退化为未登录；写抛错 ⇒ 本次运行仍以内存为准（boot 路径不许崩）", () => {
    const registry = createSavedAccountRegistry({
      store: {
        load: () => {
          throw new Error("sqlite is having a day");
        },
        save: () => {
          throw new Error("disk full");
        },
      },
    });

    expect(registry.snapshot().activeAddress).toBeUndefined();
    expect(registry.add({ address: address(1), source: IMPORTED })).toBe("added");
    expect(registry.snapshot().activeAddress).toBe(address(1));
  });
});
