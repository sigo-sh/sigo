// 活跃账户整机测试（ADR-0173 主接缝的 mobile 腿）：真注册表 + 真 KV 适配器，只把 KV 底座换成内存。
// 覆盖冷启恢复、脏数据容错与「已删来源的条目解码时丢弃」（ADR-0182 决策 1 / 5）。
import { describe, expect, it, vi } from "vitest";

import type { AccountSource } from "@sigla/account";
import { createSavedAccountRegistry } from "@sigla/account/shell";
import type { Address } from "@sigla/shared-kernel";

import { createActiveAccountStore } from "./activeAccountStore";
import {
  createSavedAccountStorage,
  SAVED_ACCOUNTS_KEY,
  type SavedAccountBackend,
} from "./savedAccountStorage";

const A1 = "0x1111111111111111111111111111111111111111" as Address;
const A2 = "0x2222222222222222222222222222222222222222" as Address;
const VAULT = "0x3333333333333333333333333333333333333333" as Address;
const AGENT = "0x4444444444444444444444444444444444444444" as Address;
const LEGACY_LAST_IDENTITY_KEY = "sigla:last-identity";
const NOW = 1_700_000_000_000;
const LOCAL: AccountSource = { kind: "localSeed", vaultId: VAULT, index: 0 };
const IMPORTED: AccountSource = { kind: "importedKey", vaultId: VAULT };

function memoryBackend(seed: Record<string, string> = {}) {
  const db = new Map(Object.entries(seed));
  const backend: SavedAccountBackend = {
    getItemSync: (key) => db.get(key) ?? null,
    setItemSync: (key, value) => void db.set(key, value),
    removeItemSync: (key) => void db.delete(key),
  };
  return { db, backend };
}

// 一次「冷启」：在同一底座上新建注册表 + 门面（模块求值期同步读的等价物）。
function coldStart(backend: SavedAccountBackend, now = () => NOW) {
  const registry = createSavedAccountRegistry({
    store: createSavedAccountStorage(backend),
    now,
  });
  return { registry, store: createActiveAccountStore(registry) };
}

function stored(address: Address, source: unknown) {
  return { address, source, addedAt: 1, lastUsedAt: 1 };
}

describe("冷启恢复与容错", () => {
  it("入列后冷启：首读即恢复活跃账户与进入方式（不闪登录）", () => {
    const { backend } = memoryBackend();
    coldStart(backend).registry.add({ address: A1, source: LOCAL });

    const { registry, store } = coldStart(backend);

    expect(store.read()).toEqual({ address: A1, loginMethod: "localWallet" });
    expect(registry.snapshot().accounts[0]?.source).toEqual(LOCAL);
  });

  it("导入私钥账户 ⇒ 进入方式同为 localWallet", () => {
    const { registry, store } = coldStart(memoryBackend().backend);
    registry.add({ address: A1, source: IMPORTED });
    expect(store.read()).toEqual({ address: A1, loginMethod: "localWallet" });
  });

  // SIGLA-2077 验收：观察账户来源已删，旧版落盘的 watch 条目解码时静默丢弃，其余条目保留，不抛错。
  it('旧版落盘列表含 {kind:"watch"} 条目 ⇒ 冷启不抛错，watch 条目被丢，其余保留', () => {
    const { backend } = memoryBackend({
      [SAVED_ACCOUNTS_KEY]: JSON.stringify({
        v: 2,
        accounts: [
          stored(A1, { kind: "watch" }),
          stored(A2, LOCAL),
          { ...stored(AGENT, { kind: "watch" }), lastUsedAt: 9 },
        ],
        activeAddress: A1,
      }),
    });

    const { registry, store } = coldStart(backend);

    expect(registry.snapshot().accounts.map((account) => account.address)).toEqual([A2]);
    // 活跃指针指向被丢的 watch 条目 ⇒ 悬空，落到剩下的账户
    expect(store.read()).toEqual({ address: A2, loginMethod: "localWallet" });
  });

  it("旧版落盘列表只有 watch 条目 ⇒ 等同没有账户（未登录），不抛错", () => {
    const { backend } = memoryBackend({
      [SAVED_ACCOUNTS_KEY]: JSON.stringify({
        v: 2,
        accounts: [stored(A1, { kind: "watch" })],
        activeAddress: A1,
      }),
    });

    const { registry, store } = coldStart(backend);

    expect(registry.snapshot().accounts).toEqual([]);
    expect(store.read()).toBeUndefined();
  });

  it.each([
    ["非 JSON", "{nope"],
    ["未知 schema 版本", JSON.stringify({ v: 99, accounts: [], activeAddress: A1 })],
    ["accounts 非数组", JSON.stringify({ v: 2, accounts: {}, activeAddress: A1 })],
  ])("整体脏数据 ⇒ 未登录：%s", (_label, raw) => {
    const { backend } = memoryBackend({ [SAVED_ACCOUNTS_KEY]: raw });
    expect(coldStart(backend).store.read()).toBeUndefined();
  });

  it("单条脏数据只丢那一条，活跃指针悬空落到剩下的最近使用者", () => {
    const good = { ...stored(A2, IMPORTED), lastUsedAt: 2 };
    const bad = { ...good, address: A1, source: { kind: "passkey" } };
    const { backend } = memoryBackend({
      [SAVED_ACCOUNTS_KEY]: JSON.stringify({ v: 2, accounts: [bad, good], activeAddress: A1 }),
    });

    expect(coldStart(backend).store.read()).toEqual({ address: A2, loginMethod: "localWallet" });
  });

  it("底座读抛错 ⇒ 未登录而不是冒泡（boot 路径不许崩）", () => {
    const backend: SavedAccountBackend = {
      getItemSync: () => {
        throw new Error("sqlite is having a day");
      },
      setItemSync: vi.fn(),
      removeItemSync: vi.fn(),
    };
    expect(coldStart(backend).store.read()).toBeUndefined();
  });

  it("移除账户时写盘失败 ⇒ 删掉整条列表兜底，下次冷启不复活", () => {
    const { db, backend } = memoryBackend();
    coldStart(backend).registry.add({ address: A1, source: LOCAL });
    const failingWrite: SavedAccountBackend = {
      ...backend,
      setItemSync: () => {
        throw new Error("disk full");
      },
    };
    const { registry, store } = coldStart(failingWrite);
    store.read();

    registry.removeMany([A1]);

    expect(db.has(SAVED_ACCOUNTS_KEY)).toBe(false);
    expect(coldStart(backend).store.read()).toBeUndefined();
  });

  it("只刷新时间戳 / 昵称 ⇒ 身份摘要引用不变", () => {
    const { registry, store } = coldStart(memoryBackend().backend);
    registry.add({ address: A1, source: LOCAL });
    const before = store.read();

    registry.rename(A1, "Main");

    expect(store.read()).toBe(before);
  });
});

describe("已删来源与旧格式（ADR-0182 决策 5：不迁移、不留兼容层）", () => {
  it.each([
    ["社交", { kind: "social", privyUserId: "did:privy:1", loginMethod: "email" }],
    ["外部钱包", { kind: "external", walletName: "MetaMask" }],
    ["关联桌面", { kind: "linkedDesktop", agentAddress: AGENT, linkedAt: 5 }],
  ] as const)("%s条目 ⇒ 解码时丢弃，活跃指针落到剩下的账户", (_label, source) => {
    const { backend } = memoryBackend({
      [SAVED_ACCOUNTS_KEY]: JSON.stringify({
        v: 2,
        accounts: [stored(A1, source), stored(A2, LOCAL)],
        activeAddress: A1,
      }),
    });
    const { registry, store } = coldStart(backend);
    expect(registry.snapshot().accounts.map((account) => account.address)).toEqual([A2]);
    expect(store.read()).toEqual({ address: A2, loginMethod: "localWallet" });
  });

  it("只有已删来源的条目 ⇒ 列表空、未登录", () => {
    const { backend } = memoryBackend({
      [SAVED_ACCOUNTS_KEY]: JSON.stringify({
        v: 2,
        accounts: [stored(A1, { kind: "external", walletName: "MetaMask" })],
        activeAddress: A1,
      }),
    });
    const { registry, store } = coldStart(backend);
    expect(registry.snapshot()).toEqual({ accounts: [], activeAddress: undefined });
    expect(store.read()).toBeUndefined();
  });

  it("v1 列表不再读 ⇒ 未登录", () => {
    const v1 = {
      v: 1,
      accounts: [{ ...stored(A1, undefined), access: { kind: "embedded", loginMethod: "google" } }],
      activeAddress: A1,
    };
    const { backend } = memoryBackend({ [SAVED_ACCOUNTS_KEY]: JSON.stringify(v1) });
    expect(coldStart(backend).store.read()).toBeUndefined();
  });

  it("旧「上次登录身份」键不再读：不迁入、不碰", () => {
    const legacy = JSON.stringify({ address: A1, loginMethod: "email" });
    const { db, backend } = memoryBackend({ [LEGACY_LAST_IDENTITY_KEY]: legacy });
    const getItemSync = vi.spyOn(backend, "getItemSync");

    expect(coldStart(backend).store.read()).toBeUndefined();
    expect(getItemSync).toHaveBeenCalledTimes(1);
    expect(getItemSync).toHaveBeenCalledWith(SAVED_ACCOUNTS_KEY);
    expect(db.get(LEGACY_LAST_IDENTITY_KEY)).toBe(legacy);
  });

  it("旧版条目上的 needsReauth 字段读时忽略", () => {
    const { backend } = memoryBackend({
      [SAVED_ACCOUNTS_KEY]: JSON.stringify({
        v: 2,
        accounts: [{ ...stored(A1, LOCAL), needsReauth: true }],
        activeAddress: A1,
      }),
    });
    expect(coldStart(backend).store.read()).toEqual({ address: A1, loginMethod: "localWallet" });
  });
});

describe("schema v2 落盘", () => {
  it("来源经写盘 → 冷启往返不变", () => {
    const sources = [
      { kind: "localSeed", vaultId: VAULT, index: 3 },
      { kind: "importedKey", vaultId: VAULT },
    ] as const;
    const { backend } = memoryBackend();
    const first = coldStart(backend);
    sources.forEach((source, i) => {
      first.registry.add({ address: `0x${String(i + 5).repeat(40)}` as Address, source });
    });

    const { registry } = coldStart(backend);
    expect(registry.snapshot().accounts.map((account) => account.source)).toEqual(sources);
  });

  it.each([
    ["localSeed 缺 index", { kind: "localSeed", vaultId: VAULT }],
    ["localSeed index 非整数", { kind: "localSeed", vaultId: VAULT, index: 1.5 }],
    ["importedKey vaultId 非地址", { kind: "importedKey", vaultId: "nope" }],
    ["v2 里出现旧 kind embedded", { kind: "embedded", loginMethod: "email" }],
  ])("单条来源脏数据只丢那一条：%s", (_label, source) => {
    const { backend } = memoryBackend({
      [SAVED_ACCOUNTS_KEY]: JSON.stringify({
        v: 2,
        accounts: [stored(A1, source), stored(A2, IMPORTED)],
        activeAddress: A2,
      }),
    });
    expect(
      coldStart(backend)
        .registry.snapshot()
        .accounts.map((a) => a.address),
    ).toEqual([A2]);
  });
});

describe("隐藏账户落盘（SIGLA-1547，ADR-0182 决策 4）", () => {
  it("隐藏状态经写盘 → 冷启往返不变；缺省字段读作可见", () => {
    const { backend } = memoryBackend();
    const first = coldStart(backend);
    first.registry.add({ address: A1, source: LOCAL });
    first.registry.add({ address: A2, source: { kind: "localSeed", vaultId: VAULT, index: 1 } });
    expect(first.registry.hide(A1)).toBe("hidden");

    const { registry } = coldStart(backend);
    expect(registry.snapshot().accounts.map((account) => account.hidden)).toEqual([true, false]);

    const legacy = memoryBackend({
      [SAVED_ACCOUNTS_KEY]: JSON.stringify({
        v: 2,
        accounts: [stored(A1, LOCAL)],
        activeAddress: A1,
      }),
    });
    expect(coldStart(legacy.backend).registry.snapshot().accounts[0]?.hidden).toBe(false);
  });

  it("非派生来源带 hidden: true ⇒ 按可见读；hidden 非布尔 ⇒ 丢那一条", () => {
    const { backend } = memoryBackend({
      [SAVED_ACCOUNTS_KEY]: JSON.stringify({
        v: 2,
        accounts: [
          { ...stored(A1, IMPORTED), hidden: true },
          { ...stored(A2, LOCAL), hidden: "yes" },
        ],
        activeAddress: A1,
      }),
    });

    const accounts = coldStart(backend).registry.snapshot().accounts;
    expect(accounts.map((account) => [account.address, account.hidden])).toEqual([[A1, false]]);
  });

  it("落盘的活跃指针指向隐藏账户 ⇒ 冷启落到可见账户", () => {
    const { backend } = memoryBackend({
      [SAVED_ACCOUNTS_KEY]: JSON.stringify({
        v: 2,
        accounts: [{ ...stored(A1, LOCAL), hidden: true }, stored(A2, IMPORTED)],
        activeAddress: A1,
      }),
    });

    expect(coldStart(backend).store.read()).toEqual({ address: A2, loginMethod: "localWallet" });
  });
});
