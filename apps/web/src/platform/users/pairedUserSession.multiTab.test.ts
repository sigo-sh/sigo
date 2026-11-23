// 同一浏览器开两个标签页（ADR-0249 §4）：两份 controller 共用一份 IndexedDB 设备会话，轮换跨标签串行、
// 先读最新持久记录再刷新——不出示另一个标签已换掉的 refresh（服务端会按重用判被盗、整条会话作废）。
import { describe, expect, it, vi } from "vitest";

import { createUserApi } from "@sigla/users/shell";

import {
  createDeviceSessionStore,
  type DeviceSessionRecord,
} from "../auth/paired-phone/deviceSessionStore";
import { createPairedUserSession } from "./pairedUserSession";

const ORIGIN = "https://api.testnet.sigla.pro";
const ADDRESS = "0x1111111111111111111111111111111111111111";
const HOUR = 3_600_000;
const T0 = Date.parse("2026-10-29T00:00:00Z");
const SESSION_EXPIRES = T0 + 30 * 24 * HOUR;
const FIRST_REFRESH = "r".repeat(43);
const user = {
  userId: "alice",
  walletAddress: ADDRESS,
  username: "alice",
  displayName: null,
  avatar: { kind: "preset", id: "default" },
  followerCount: 0,
  followingCount: 0,
  bio: null,
  showTradingStats: true,
  discoverable: true,
  createdAt: "2026-10-01T00:00:00Z",
  usernameChangeAvailableAt: null,
};
const device: DeviceSessionRecord = {
  version: 2,
  apiOrigin: ORIGIN,
  network: "testnet",
  sessionId: "session-1",
  refreshToken: FIRST_REFRESH,
  userId: "alice",
  client: "web",
  walletAddress: ADDRESS,
  agentName: "sigla-abcdef",
  agentAddress: "0x2222222222222222222222222222222222222222",
  expiresAt: SESSION_EXPIRES,
};

/** 跨标签互斥替身（浏览器里是 `navigator.locks`）。 */
function sharedLock() {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const result = (tails.get(key) ?? Promise.resolve()).then(task, task);
    tails.set(
      key,
      result.catch(() => undefined),
    );
    return result;
  };
}

/** 一份 IndexedDB + 一个只认当前 refresh 的服务端（不模拟宽限，旧 refresh 一律判被盗）。 */
function browser() {
  let now = T0;
  let issued = 0;
  let currentRefresh = FIRST_REFRESH;
  const accepted = new Set<string>();
  const values = new Map<string, unknown>();
  const refreshLock = sharedLock();
  const api = createUserApi({
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname.replace("/api/user/v1", "");
      if (path === "/auth/refresh") {
        const { refreshToken } = (await request.json()) as { refreshToken: string };
        if (refreshToken !== currentRefresh)
          return Response.json({ error: "SESSION_COMPROMISED" }, { status: 401 });
        issued += 1;
        currentRefresh = `${"R".repeat(41)}${String(issued).padStart(2, "0")}`;
        const access = `${"A".repeat(41)}${String(issued).padStart(2, "0")}`;
        accepted.add(access);
        return Response.json({
          accessToken: access,
          accessTokenExpiresAt: new Date(now + HOUR).toISOString(),
          refreshToken: currentRefresh,
          sessionExpiresAt: new Date(SESSION_EXPIRES).toISOString(),
          user,
        });
      }
      const bearer = request.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
      if (!accepted.has(bearer))
        return Response.json({ error: "SESSION_INVALID" }, { status: 401 });
      return Response.json({ userId: "bob", isFollowing: true });
    },
  });
  function openTab() {
    const devices = createDeviceSessionStore({
      persistence: {
        read: (key) => Promise.resolve(structuredClone(values.get(key))),
        write: (key, value) => {
          values.set(key, structuredClone(value));
          return Promise.resolve();
        },
        remove: (key) => {
          values.delete(key);
          return Promise.resolve();
        },
      },
      network: "testnet",
      apiOrigin: ORIGIN,
      now: () => now,
    });
    const runtime = createPairedUserSession({
      devices,
      api,
      origin: () => ORIGIN,
      now: () => now,
      refreshLock,
      onSessionCleared: vi.fn(),
    });
    runtime.start();
    return { devices, controller: runtime.session };
  }
  return {
    values,
    openTab,
    advance(ms: number) {
      now += ms;
    },
    issued: () => issued,
  };
}

async function twoTabs() {
  const b = browser();
  const first = b.openTab();
  await first.devices.save(device);
  await vi.waitFor(() => expect(first.controller.snapshot().status).toBe("ready"));
  await vi.waitFor(() => expect(b.issued()).toBe(1));
  const second = b.openTab();
  await vi.waitFor(() => expect(second.controller.snapshot().status).toBe("ready"));
  return { b, tabs: [first, second] as const };
}

describe("两个标签页共用一条设备会话（ADR-0249 §4）", () => {
  it("后打开的标签恢复时用前一个写回的 refresh", async () => {
    const { b, tabs } = await twoTabs();
    expect(b.issued()).toBe(2);
    for (const tab of tabs) expect(tab.controller.snapshot().status).toBe("ready");
  });

  it("另一个标签已轮换：本标签 access 过期后采用 IndexedDB 里最新的 refresh 刷新，不被判被盗", async () => {
    const { b, tabs } = await twoTabs();
    b.advance(HOUR);

    await expect(tabs[0].controller.followUser("bob")).resolves.toMatchObject({
      isFollowing: true,
    });
    await expect(tabs[1].controller.followUser("bob")).resolves.toMatchObject({
      isFollowing: true,
    });

    expect(b.issued()).toBe(4);
    for (const tab of tabs) expect(tab.controller.snapshot()).toMatchObject({ status: "ready" });
  });

  it("两个标签同时刷新：跨标签串行，都不被判被盗", async () => {
    const { b, tabs } = await twoTabs();
    b.advance(HOUR);

    await Promise.all(tabs.map((tab) => tab.controller.followUser("bob")));

    expect(b.issued()).toBe(4);
    for (const tab of tabs) expect(tab.controller.snapshot()).toMatchObject({ status: "ready" });
    expect(b.values.get("sigla.deviceSession.testnet")).toMatchObject({
      refreshToken: `${"R".repeat(41)}04`,
    });
  });
});
