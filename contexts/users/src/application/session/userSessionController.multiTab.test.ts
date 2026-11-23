// 多个 controller 共用一份持久记录（web 多标签页，ADR-0249 §4）：轮换跨标签串行，先读最新记录再刷新，
// 不出示别的标签已换掉的 refresh——否则服务端按重用判被盗。只经 controller 公开面观察。
import { describe, expect, it, vi } from "vitest";

import type { UserSessionResult } from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import type { UserSessionRecord, UserSessionTarget } from "../../domain/userSession";
import type { UserSessionStore } from "../ports";
import {
  ADDRESS_A,
  apiOf,
  HOUR,
  NOW,
  pairOf,
  SESSION_A,
  setup,
  waitStatus,
} from "./testing/userSessionControllerHarness";

/** 服务端替身：只认当前那枚 refresh，出示任何旧的都判被盗（不模拟 60 秒宽限，放大误判）。 */
function strictServer() {
  let current = SESSION_A.refreshToken;
  let issued = 0;
  const refreshSession = vi.fn(async (token: string): Promise<UserSessionResult> => {
    await Promise.resolve();
    if (token !== current)
      throw new UserApiError("unauthorized", { status: 401, serverCode: "SESSION_COMPROMISED" });
    issued += 1;
    current = `${"N".repeat(40)}${String(issued).padStart(3, "0")}`;
    return pairOf(`${"X".repeat(40)}${String(issued).padStart(3, "0")}`, current, clock.now);
  });
  return apiOf({ refreshSession });
}

const clock = { now: NOW };

/** 两个标签页共享的持久层（IndexedDB 那样，读到的是最近一次写入）。 */
function sharedStore(): UserSessionStore {
  let record: UserSessionRecord | null = SESSION_A;
  return {
    read: vi.fn(async (_target: UserSessionTarget) => {
      await Promise.resolve();
      return record;
    }),
    write: vi.fn(async (_target: UserSessionTarget, next: UserSessionRecord) => {
      await Promise.resolve();
      record = next;
    }),
    removeIfTokenMatches: vi.fn(async (_target: UserSessionTarget, token: string) => {
      if (record?.refreshToken !== token) return false;
      record = null;
      return true;
    }),
    removeAllForWallet: vi.fn(() => Promise.resolve([])),
  };
}

/** 跨标签的互斥锁替身（web 用 `navigator.locks`）。 */
function sharedLock() {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const previous = tails.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    tails.set(
      key,
      result.catch(() => undefined),
    );
    return result;
  };
}

async function twoTabs() {
  clock.now = NOW;
  const api = strictServer();
  const store = sharedStore();
  const refreshLock = sharedLock();
  const tabs = [setup({ api, store, refreshLock }), setup({ api, store, refreshLock })];
  for (const tab of tabs) {
    tab.controller.bindWallet(ADDRESS_A);
    await waitStatus(tab.controller, "ready");
  }
  const advance = (ms: number) => {
    clock.now += ms;
    for (const tab of tabs) tab.advance(ms);
  };
  return { api, store, tabs, advance };
}

describe("多标签页共用一条会话的轮换", () => {
  it("先后恢复的两个标签：后一个用前一个写回的 refresh，不重放旧的", async () => {
    const { api, tabs } = await twoTabs();

    expect(api.refreshSession).toHaveBeenCalledTimes(2);
    for (const tab of tabs) expect(tab.controller.snapshot().status).toBe("ready");
  });

  it("另一个标签已轮换：本标签 access 过期时采用存储里最新的 refresh 再刷新，不被判被盗", async () => {
    const { api, tabs, advance } = await twoTabs();
    advance(HOUR);

    await expect(tabs[0]!.controller.readAccessToken()).resolves.toMatch(/^X{40}003$/);
    await expect(tabs[1]!.controller.readAccessToken()).resolves.toMatch(/^X{40}004$/);

    expect(api.refreshSession).toHaveBeenCalledTimes(4);
    for (const tab of tabs) expect(tab.controller.snapshot().status).toBe("ready");
  });

  it("两个标签同时刷新：跨标签串行，后一个采用前一个刚写回的 refresh", async () => {
    const { api, store, tabs, advance } = await twoTabs();
    advance(HOUR);

    const tokens = await Promise.all(tabs.map((tab) => tab.controller.readAccessToken()));

    expect(new Set(tokens).size).toBe(2);
    expect(api.refreshSession).toHaveBeenCalledTimes(4);
    for (const tab of tabs) expect(tab.controller.snapshot().status).toBe("ready");
    await expect(
      store.read({ apiOrigin: SESSION_A.apiOrigin, walletAddress: ADDRESS_A }),
    ).resolves.toMatchObject({ refreshToken: expect.stringMatching(/^N{40}004$/) });
  });
});
