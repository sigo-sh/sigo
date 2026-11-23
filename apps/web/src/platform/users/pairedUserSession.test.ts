import { describe, expect, it, vi } from "vitest";

import { createUserApi } from "@sigla/users/shell";

import {
  createDeviceSessionStore,
  type DeviceSessionRecord,
} from "../auth/paired-phone/deviceSessionStore";
import { createPairedUserSession } from "./pairedUserSession";

const ORIGIN = "https://api.testnet.sigla.pro";
const ADDRESS = "0x1111111111111111111111111111111111111111";
const KEY = "sigla.deviceSession.testnet";
const HOUR = 3_600_000;
const T0 = Date.parse("2026-10-29T00:00:00Z");
const SESSION_EXPIRES = T0 + 30 * 24 * HOUR;
const token = (char: string) => char.repeat(43);
const device = (refreshToken = token("r"), sessionId = "session-1"): DeviceSessionRecord => ({
  version: 2,
  apiOrigin: ORIGIN,
  network: "testnet",
  sessionId,
  refreshToken,
  userId: "alice",
  client: "web",
  walletAddress: ADDRESS,
  agentName: "sigla-abcdef",
  agentAddress: "0x2222222222222222222222222222222222222222",
  expiresAt: SESSION_EXPIRES,
});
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

/**
 * 假 users 后端：每次 `/auth/refresh` 按当前时钟签下一对（access `a<n>`、refresh `r<n>`，access 1 小时），
 * 只认最新的 access；`refreshReply` 可整体顶掉刷新的响应。
 */
function harness() {
  let now = T0;
  let issued = 0;
  let currentAccess: string | null = null;
  const requests: Request[] = [];
  const values = new Map<string, unknown>();
  let refreshReply: (() => Response | Promise<Response>) | null = null;
  let held: Promise<Response> | null = null;
  const sessions = createDeviceSessionStore({
    persistence: {
      read: (key) => Promise.resolve(values.get(key)),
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
  async function reply(request: Request): Promise<Response> {
    requests.push(request.clone());
    const path = new URL(request.url).pathname.replace("/api/user/v1", "");
    if (path === "/auth/refresh") {
      if (refreshReply) return refreshReply();
      issued += 1;
      currentAccess = token(String.fromCharCode(96 + issued));
      return Response.json({
        accessToken: currentAccess,
        accessTokenExpiresAt: new Date(now + HOUR).toISOString(),
        refreshToken: `${"R".repeat(42)}${issued}`,
        sessionExpiresAt: new Date(SESSION_EXPIRES).toISOString(),
        user,
      });
    }
    if (held) {
      const response = held;
      held = null;
      return response;
    }
    if (request.headers.get("Authorization") !== `Bearer ${currentAccess}`)
      return Response.json({ error: "SESSION_INVALID" }, { status: 401 });
    return Response.json({ userId: "bob", isFollowing: true });
  }
  const api = createUserApi({ fetch: async (input, init) => reply(new Request(input, init)) });
  const runtime = createPairedUserSession({
    devices: sessions,
    api,
    origin: () => ORIGIN,
    now: () => now,
    onSessionCleared: vi.fn(),
  });
  const stop = runtime.start();
  return {
    sessions,
    values,
    requests,
    controller: runtime.session,
    stop,
    advance(ms: number) {
      now += ms;
    },
    refreshRequests: () =>
      requests.filter((request) => new URL(request.url).pathname.endsWith("/auth/refresh")),
    rejectRefresh(code: string) {
      refreshReply = () => Response.json({ error: code }, { status: 401 });
    },
    /** 下一个业务请求挂起，返回放行函数。 */
    hold(): (response: Response) => void {
      let release: (response: Response) => void = () => undefined;
      held = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    offline(on: boolean) {
      refreshReply = on ? () => Promise.reject(new TypeError("Failed to fetch")) : null;
    },
  };
}

describe("扫码设备会话接入轮换凭据（ADR-0249）", () => {
  it("恢复时用本机的 refresh token 换出一对；本机存储只留新的 refresh token，access 只在内存", async () => {
    const h = harness();
    await h.sessions.save(device());
    await vi.waitFor(() =>
      expect(h.controller.snapshot()).toMatchObject({ status: "ready", userId: "alice" }),
    );
    expect(await h.refreshRequests()[0]?.json()).toEqual({ refreshToken: token("r") });
    await vi.waitFor(() => expect(h.sessions.current()?.refreshToken).toBe(`${"R".repeat(42)}1`));
    const persisted = h.values.get(KEY);
    expect(persisted).toMatchObject({ refreshToken: `${"R".repeat(42)}1`, userId: "alice" });
    expect(JSON.stringify(persisted)).not.toContain(token("a"));
    expect(Object.keys(persisted as object)).not.toContain("accessToken");

    await expect(h.controller.followUser("bob")).resolves.toEqual({
      userId: "bob",
      isFollowing: true,
    });
    expect(h.requests.at(-1)?.headers.get("Authorization")).toBe(`Bearer ${token("a")}`);
    // 写回轮换结果不算换了会话：不会再触发一轮恢复 / 刷新。
    expect(h.refreshRequests()).toHaveLength(1);
    h.stop();
  });

  it("页面开过 1 小时：access 过期后静默刷新再发请求，不掉回登录（开发登录同一条路径）", async () => {
    const h = harness();
    await h.sessions.save(device());
    await vi.waitFor(() => expect(h.controller.snapshot().status).toBe("ready"));
    h.advance(HOUR);
    await expect(h.controller.followUser("bob")).resolves.toMatchObject({ isFollowing: true });
    expect(h.requests.at(-1)?.headers.get("Authorization")).toBe(`Bearer ${token("b")}`);
    expect(h.refreshRequests()).toHaveLength(2);
    expect(h.controller.snapshot()).toMatchObject({ status: "ready", sessionPresent: true });
    await vi.waitFor(() =>
      expect(h.values.get(KEY)).toMatchObject({ refreshToken: `${"R".repeat(42)}2` }),
    );
  });

  it("刷新被判被盗：清本机设备会话，signed-out 原因为 compromised", async () => {
    const h = harness();
    h.rejectRefresh("SESSION_COMPROMISED");
    await h.sessions.save(device());
    await vi.waitFor(() =>
      expect(h.controller.snapshot()).toMatchObject({
        status: "signed-out",
        signedOutReason: "compromised",
      }),
    );
    await vi.waitFor(() => expect(h.sessions.current()).toBeNull());
    expect(h.values.has(KEY)).toBe(false);
    h.stop();
  });

  it("会话到期刷新被拒（SESSION_EXPIRED）：清本机设备会话，原因为 expired", async () => {
    const h = harness();
    h.rejectRefresh("SESSION_EXPIRED");
    await h.sessions.save(device());
    await vi.waitFor(() =>
      expect(h.controller.snapshot()).toMatchObject({
        status: "signed-out",
        signedOutReason: "expired",
      }),
    );
    await vi.waitFor(() => expect(h.sessions.current()).toBeNull());
    h.stop();
  });

  it("离线打开：按本机记录进入 ready、凭据保留；联网后第一个请求再刷新", async () => {
    const h = harness();
    h.offline(true);
    await h.sessions.save(device());
    await vi.waitFor(() => expect(h.controller.snapshot().status).toBe("ready"));
    expect(h.sessions.current()?.refreshToken).toBe(token("r"));
    h.offline(false);
    await expect(h.controller.followUser("bob")).resolves.toMatchObject({ isFollowing: true });
    h.stop();
  });

  it("A→B→A 的旧关注成功不能变成新扫码会话的成功", async () => {
    const h = harness();
    await h.sessions.save(device());
    await vi.waitFor(() => expect(h.controller.snapshot().status).toBe("ready"));
    const finish = h.hold();
    const oldWrite = h.controller.followUser("bob").catch((error: unknown) => error);
    await h.sessions.clear();
    await h.sessions.save(device(token("n"), "session-2"));
    await vi.waitFor(() => expect(h.controller.snapshot().status).toBe("ready"));
    finish(Response.json({ userId: "bob", isFollowing: true }));
    expect(await oldWrite).toMatchObject({ code: "superseded" });
    expect(h.sessions.current()?.sessionId).toBe("session-2");
    h.stop();
  });

  it("不把其他 API 环境的凭据用于当前 users 请求", async () => {
    const h = harness();
    await h.sessions.save({ ...device(), apiOrigin: "https://api.sigla.pro" });
    await vi.waitFor(() => expect(h.controller.snapshot().status).toBe("signed-out"));
    expect(h.requests).toHaveLength(0);
    h.stop();
  });
});
