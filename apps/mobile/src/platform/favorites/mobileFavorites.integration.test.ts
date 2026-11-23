import { describe, expect, it, vi } from "vitest";

import { perpFavoriteMarketEntry } from "@sigla/perps";
import { type UserSessionSnapshot } from "@sigla/users";
import { watchedTradersStore } from "@sigla/users/testing";

import { hydrateMobileFavorites } from "./hydrateMobileFavorites";
import { bindMobileFavorites, importGuestFavorites, mobileFavorites } from "./mobileFavorites";

const coinFavoritesStore = perpFavoriteMarketEntry.store;

const external = vi.hoisted(() => ({
  storage: new Map<string, string>(),
  snapshot: undefined as UserSessionSnapshot | undefined,
  listeners: new Set<() => void>(),
  failReads: false,
  epoch: 0,
  writeGate: undefined as Promise<void> | undefined,
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../users/userSessionSecureStore", () => ({ userSessionSecureStore: {} }));
vi.mock("expo-sqlite/kv-store", () => ({
  Storage: {
    getItem: async (key: string) => {
      if (external.failReads) throw new Error("SQLite unavailable");
      return external.storage.get(key) ?? null;
    },
    setItem: async (key: string, value: string) => {
      await external.writeGate;
      external.storage.set(key, value);
    },
    removeItem: async (key: string) => {
      external.storage.delete(key);
    },
  },
}));
vi.mock("../users/profileCapability", () => ({ isProfileCapabilityAvailable: () => true }));
vi.mock("../auth/activeAccountStore", () => ({
  activeAccountStore: {
    read: () => ({ loginMethod: "localWallet" }),
    subscribe: (listener: () => void) => {
      external.listeners.add(listener);
      return () => external.listeners.delete(listener);
    },
  },
}));
vi.mock("../users/mobileUserSession", () => ({
  mobileUserSession: {
    snapshot: () => external.snapshot,
    subscribe: (listener: () => void) => {
      external.listeners.add(listener);
      return () => external.listeners.delete(listener);
    },
  },
}));

function session(userId: string | null): UserSessionSnapshot {
  return {
    status: userId === null ? "signed-out" : "ready",
    userId,
    walletAddress: userId === null ? null : `0x${userId === "a" ? "a" : "b"}`.padEnd(42, "0"),
    apiOrigin: "https://api.testnet.sigla.pro",
    sessionPresent: userId !== null,
    signedOutReason: null,
    signOutNotice: "none",
    signingOut: false,
    error: null,
    loginAvailable: true,
    revision: 1,
    walletEpoch: external.epoch,
  };
}
function bind(userId: string | null) {
  external.epoch += 1;
  external.snapshot = session(userId);
  for (const listener of external.listeners) listener();
}

describe("Mobile 收藏接线", () => {
  it("本机恢复失败会拒绝初始化，数据库恢复后可重试", async () => {
    external.failReads = true;
    try {
      await expect(hydrateMobileFavorites()).rejects.toThrow();
    } finally {
      external.failReads = false;
    }
    await expect(hydrateMobileFavorites()).resolves.toBeUndefined();
  });
  it("收藏交易员沿用同一份逐项收藏投影：游客本机、登录后云端、明确导入后带过来", async () => {
    const { platformRuntime } = await import("../../boot/platformRuntime");
    const address = "0x" + "a".repeat(40);
    const key = `sigla:favorites:${platformRuntime.network.getCurrentNetwork()}:sigla-trader-favorites-v1`;
    external.storage.set(key, JSON.stringify({ state: { keys: [address] }, version: 0 }));
    bind(null);
    await hydrateMobileFavorites();
    const dispose = await bindMobileFavorites();
    try {
      expect(watchedTradersStore.getState().keys).toEqual([address]);
      bind("a");
      await vi.waitFor(() => expect(mobileFavorites.snapshot().ready).toBe(true));
      expect(watchedTradersStore.getState().keys).toEqual([]);
      await importGuestFavorites();
      expect(watchedTradersStore.getState().keys).toEqual([address]);
      expect(mobileFavorites.snapshot().items).toContainEqual({
        marketType: "trader",
        marketKey: address,
        selected: true,
        version: 0,
      });
    } finally {
      const identity = mobileFavorites.snapshot().identity;
      if (identity) await mobileFavorites.clear(identity);
      dispose();
      // 本文件共用模块级 store / 控制器：还原游客集合，免得下一例把收藏交易员一起导入。
      watchedTradersStore.setState({ keys: [] });
      external.storage.delete(key);
    }
  });

  it("游客集合不自动归属；明确导入后切钱包与退出仍互相隔离", async () => {
    const { platformRuntime } = await import("../../boot/platformRuntime");
    const key = `sigla:favorites:${platformRuntime.network.getCurrentNetwork()}:sigla-perp-favorites-v3`;
    external.storage.set(key, JSON.stringify({ state: { keys: ["BTC"] }, version: 0 }));
    bind(null);
    await hydrateMobileFavorites();
    const dispose = await bindMobileFavorites();
    try {
      expect(coinFavoritesStore.getState().keys).toEqual(["BTC"]);
      bind("a");
      await vi.waitFor(() => expect(mobileFavorites.snapshot().ready).toBe(true));
      expect(coinFavoritesStore.getState().keys).toEqual([]);
      coinFavoritesStore.getState().toggle("ETH");
      await vi.waitFor(() => expect(mobileFavorites.snapshot().pendingCount).toBe(1));
      await importGuestFavorites();
      expect(coinFavoritesStore.getState().keys).toEqual(["ETH", "BTC"]);
      bind("b");
      await vi.waitFor(() => expect(mobileFavorites.snapshot().ready).toBe(true));
      expect(coinFavoritesStore.getState().keys).toEqual([]);
      bind("a");
      await vi.waitFor(() => expect(mobileFavorites.snapshot().ready).toBe(true));
      expect(coinFavoritesStore.getState().keys).toEqual(["ETH", "BTC"]);
      expect(mobileFavorites.snapshot().pendingCount).toBe(2);
      const identity = mobileFavorites.snapshot().identity;
      if (!identity) throw new Error("missing identity");
      await mobileFavorites.clear(identity);
      bind(null);
      expect(coinFavoritesStore.getState().keys).toEqual(["BTC"]);
      expect(JSON.parse(external.storage.get(key) ?? "null")).toMatchObject({
        state: { keys: ["BTC"] },
      });
      coinFavoritesStore.getState().add("SOL");
      bind("a");
      await vi.waitFor(() => expect(mobileFavorites.snapshot().ready).toBe(true));
      let release!: () => void;
      external.writeGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const importing = importGuestFavorites();
      await vi.waitFor(() => expect(mobileFavorites.snapshot().pendingCount).toBe(1));
      bind("b");
      bind("a");
      release();
      external.writeGate = undefined;
      await importing;
      expect(coinFavoritesStore.getState().keys).toEqual(["BTC"]);
    } finally {
      dispose();
    }
  });
});
