import { describe, expect, it, vi } from "vitest";

import {
  type FavoriteCache,
  type FavoriteChange,
  type FavoriteIdentity,
  type FavoriteSyncApi,
} from "@sigla/users";
import { createFavoriteSyncController } from "@sigla/users/shell";

const identity: FavoriteIdentity = {
  apiOrigin: "https://api.testnet.sigla.pro",
  userId: "user-a",
  walletAddress: "0x" + "a".repeat(40),
  network: "testnet",
};

function setup(initial?: FavoriteCache) {
  const saved = new Map<string, FavoriteCache>();
  if (initial) saved.set("user-a", initial);
  const storage = {
    read: async (scope: FavoriteIdentity) => saved.get(scope.userId) ?? null,
    write: async (scope: FavoriteIdentity, cache: FavoriteCache) => {
      saved.set(scope.userId, structuredClone(cache));
    },
    remove: async (scope: FavoriteIdentity) => {
      saved.delete(scope.userId);
    },
  };
  const controller = createFavoriteSyncController({ storage, randomId: () => crypto.randomUUID() });
  return { controller, storage, saved };
}

describe("用户收藏编排", () => {
  it("临时缓存读取失败可安全重读，不覆盖磁盘上的待同步项", async () => {
    const change: FavoriteChange = {
      id: crypto.randomUUID(),
      marketType: "perps",
      marketKey: "BTC",
      selected: true,
      baseVersion: 0,
    };
    const read = vi
      .fn()
      .mockRejectedValueOnce(new Error("storage temporarily unavailable"))
      .mockResolvedValue({ items: [], pending: [change] });
    const controller = createFavoriteSyncController({
      randomId: () => crypto.randomUUID(),
      storage: { read, write: async () => undefined, remove: async () => undefined },
    });
    await controller.bindIdentity(identity);
    expect(controller.snapshot().storageFailed).toBe(true);
    await controller.synchronize({
      read: async () => ({ items: [], nextCursor: null }),
      apply: async () => ({
        results: [
          {
            id: change.id,
            status: "applied",
            item: { marketType: "perps", marketKey: "BTC", selected: true, version: 1 },
          },
        ],
      }),
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(controller.snapshot()).toMatchObject({
      storageFailed: false,
      pendingCount: 0,
      items: [{ selected: true, version: 1 }],
    });
  });
  it("离线 true→false 遇云端 true 收敛时，旧 false 不能借收敛重新覆盖云端", async () => {
    const { controller } = setup({
      items: [{ marketType: "perps", marketKey: "BTC", selected: false, version: 1 }],
      pending: [],
    });
    await controller.bindIdentity(identity);
    await controller.setSelected("perps", "BTC", true);
    await controller.setSelected("perps", "BTC", false);
    const apply = vi.fn(async ([change]: readonly FavoriteChange[]) => {
      if (!change) throw new Error("missing change");
      return {
        results: [
          {
            id: change.id,
            status: change.selected ? ("converged" as const) : ("applied" as const),
            item: {
              marketType: "perps" as const,
              marketKey: "BTC",
              selected: change.selected,
              version: change.selected ? 2 : 3,
            },
          },
        ],
      };
    });
    await controller.synchronize({
      read: async () => ({
        items: [{ marketType: "perps", marketKey: "BTC", selected: true, version: 2 }],
        nextCursor: null,
      }),
      apply,
    });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(controller.snapshot()).toMatchObject({
      pendingCount: 0,
      conflicts: 1,
      items: [{ selected: true, version: 2 }],
    });
  });
  it("退出清理尚未完成时重新登录，要等清理完成再恢复，不能带回旧待同步项", async () => {
    const { storage } = setup({
      items: [],
      pending: [
        {
          id: crypto.randomUUID(),
          marketType: "perps",
          marketKey: "OLD",
          selected: true,
          baseVersion: 0,
        },
      ],
    });
    let removed!: () => void;
    let started!: () => void;
    const removing = new Promise<void>((resolve) => {
      started = resolve;
    });
    const controller = createFavoriteSyncController({
      randomId: () => crypto.randomUUID(),
      storage: {
        ...storage,
        remove: async (scope) => {
          started();
          await new Promise<void>((resolve) => {
            removed = resolve;
          });
          await storage.remove(scope);
        },
      },
    });
    await controller.bindIdentity(identity);
    const clearing = controller.clear(identity);
    await removing;
    await controller.bindIdentity(null);
    const login = controller.bindIdentity(identity);
    removed();
    await Promise.all([clearing, login]);
    expect(controller.snapshot()).toMatchObject({
      identity: { userId: "user-a" },
      pendingCount: 0,
      items: [],
    });
  });
  it("A→B→A 后旧读取作废；清理也挡住尚未完成的本机恢复", async () => {
    const { controller } = setup();
    await controller.bindIdentity(identity);
    let finish!: (value: {
      items: { marketType: "perps"; marketKey: string; selected: boolean; version: number }[];
      nextCursor: null;
    }) => void;
    const sync = controller.synchronize({
      read: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      apply: vi.fn(),
    });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    await controller.bindIdentity({ ...identity, userId: "user-b" });
    await controller.bindIdentity(identity);
    finish({
      items: [{ marketType: "perps", marketKey: "OLD", selected: true, version: 1 }],
      nextCursor: null,
    });
    await sync;
    expect(controller.snapshot().items).toEqual([]);
  });
  it("切钱包和退出后迟到的响应不能重建已清收藏", async () => {
    const { controller, saved } = setup();
    await controller.bindIdentity(identity);
    await controller.setSelected("perps", "BTC", true);
    let finish!: (value: { items: []; nextCursor: null }) => void;
    const reading = new Promise<{ items: []; nextCursor: null }>((resolve) => {
      finish = resolve;
    });
    const apply = vi.fn();
    const sync = controller.synchronize({ read: () => reading, apply });
    await Promise.resolve();
    await controller.bindIdentity({ ...identity, userId: "user-b" });
    await controller.clear(identity);
    finish({ items: [], nextCursor: null });
    await sync;
    expect(apply).not.toHaveBeenCalled();
    expect(saved.has("user-a")).toBe(false);
    expect(controller.snapshot()).toMatchObject({ identity: { userId: "user-b" }, items: [] });
  });
  it("同项云端更新胜过离线旧意图，连续本机切换在成功后接续新版本", async () => {
    const { controller } = setup({
      items: [{ marketType: "perps", marketKey: "BTC", selected: true, version: 1 }],
      pending: [],
    });
    await controller.bindIdentity(identity);
    await controller.setSelected("perps", "BTC", false);
    await controller.setSelected("perps", "BTC", true);
    const conflict: FavoriteSyncApi = {
      read: async () => ({ items: [], nextCursor: null }),
      apply: vi.fn(async (changes) => ({
        results: [
          {
            id: changes[0]!.id,
            status: "conflict" as const,
            item: { marketType: "perps" as const, marketKey: "BTC", selected: false, version: 3 },
          },
        ],
      })),
    };
    await controller.synchronize(conflict);
    expect(controller.snapshot()).toMatchObject({
      pendingCount: 0,
      conflicts: 1,
      items: [{ selected: false, version: 3 }],
    });
    expect(conflict.apply).toHaveBeenCalledTimes(1);
    await controller.setSelected("spot", "@1", true);
    await controller.setSelected("spot", "@1", false);
    const bases: number[] = [];
    await controller.synchronize({
      read: async () => ({ items: [], nextCursor: null }),
      apply: async ([change]) => {
        if (!change) throw new Error("missing change");
        bases.push(change.baseVersion);
        return {
          results: [
            { id: change.id, status: "applied", item: { ...change, version: bases.length } },
          ],
        };
      },
    });
    expect(bases).toEqual([0, 1]);
    expect(controller.snapshot().pendingCount).toBe(0);
  });
  it("离线修改跨重启保留，联网按原始操作幂等补交", async () => {
    const { controller, storage } = setup();
    await controller.bindIdentity(identity);
    await controller.setSelected("perps", "BTC", true);
    expect(controller.snapshot()).toMatchObject({
      pendingCount: 1,
      items: [expect.objectContaining({ marketKey: "BTC", selected: true })],
    });
    const restored = createFavoriteSyncController({ storage, randomId: () => crypto.randomUUID() });
    await restored.bindIdentity(identity);
    const api: FavoriteSyncApi = {
      read: vi.fn(async () => ({ items: [], nextCursor: null })),
      apply: vi.fn(async (changes: readonly FavoriteChange[]) => ({
        results: changes.map((change) => ({
          id: change.id,
          status: "applied" as const,
          item: {
            marketType: change.marketType,
            marketKey: change.marketKey,
            selected: change.selected,
            version: 1,
          },
        })),
      })),
    };
    await restored.synchronize(api);
    expect(restored.snapshot()).toMatchObject({
      pendingCount: 0,
      items: [expect.objectContaining({ marketKey: "BTC", selected: true, version: 1 })],
    });
  });
});
