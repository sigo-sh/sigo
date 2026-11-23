import type { Page, WebSocketRoute } from "@playwright/test";

import { expect } from "../fixtures/test";

const ADDRESS = "0x1111111111111111111111111111111111111111";
const TOKEN = "u".repeat(43);
const REFRESH_TOKEN = "f".repeat(43);
/** Web 本机出码：编号由密钥推出、每次不同，只认路径形状。 */
const PAIRING_SOCKET = /\/pairings\/[A-Za-z0-9_-]{43}\/socket$/;
const PAIRING_REGISTRATION = /^\/pairings\/[A-Za-z0-9_-]{43}$/;

/** 只替外部 HTTP/WS；登录仍从二维码、兑换、设备存储与真实 users controller 进入。 */
export async function installProfileUserMock(page: Page, username: string | null = null) {
  let own = {
    userId: "self-user",
    walletAddress: ADDRESS,
    username,
    displayName: null as string | null,
    avatar: { kind: "preset", id: "default" } as
      { kind: "preset"; id: "default" } | { kind: "upload"; url: string },
    followerCount: 0,
    followingCount: 0,
    createdAt: "2026-10-01T00:00:00Z",
    usernameChangeAvailableAt: null as string | null,
    bio: null as string | null,
    showTradingStats: false,
    discoverable: true,
  };
  let following = false;
  let agentName = "";
  let socket: WebSocketRoute | null = null;
  let loseProfileAck = false;
  let avatarVersion = 0;
  let expired = false;
  const writes: {
    method: string;
    path: string;
    body: string;
    authorization: string | undefined;
  }[] = [];
  const publicReads: (string | undefined)[] = [];
  // 登录后侧栏 Bot 入口会读 bot Worker 的 /me，本组旅程不关心它：503 认领掉，免得被出网闸拦。
  await page.route(/^http:\/\/(localhost|127\.0\.0\.1):8788\//, (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  const publicSelf = () => ({
    userId: own.userId,
    username: own.username,
    displayName: own.displayName,
    avatar: own.avatar,
    followerCount: own.followerCount,
    followingCount: own.followingCount,
    bio: own.bio,
    joinedAt: own.createdAt,
  });
  // 登录后侧栏私信收件箱与个人页 Message 入口读 social（SIGLA-2134 / 2290）：本组旅程不验，收件箱 WS 认领后静默、
  // 群头回空表、其余 503（Message 按钮不出）。
  await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
  await page.route("**/api/social/v1/**", (route) =>
    new URL(route.request().url()).pathname.endsWith("/inbox/group-heads")
      ? route.fulfill({ json: { groups: [], at: new Date().toISOString() } })
      : route.fulfill({ status: 503, json: { error: "SERVICE_UNAVAILABLE" } }),
  );
  await page.routeWebSocket("**/api/user/v1/**", (ws) => {
    if (PAIRING_SOCKET.test(new URL(ws.url()).pathname)) {
      socket = ws;
      // 取消后重开扫码会换一条连接：旧连接关了就不再是 approve 的目标
      ws.onClose(() => {
        if (socket === ws) socket = null;
      });
      ws.send(JSON.stringify({ status: "created", expiresAt: Date.now() + 120_000 }));
    }
  });
  await page.route("**/api/user/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/user/v1", "");
    const method = request.method();
    const authorization = request.headers()["authorization"];
    const body = request.postData() ?? "";
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204 });
      return;
    }
    if (method !== "GET") writes.push({ method, path, body, authorization });
    if (method === "PUT" && PAIRING_REGISTRATION.test(path)) {
      agentName = (request.postDataJSON() as { agentName: string }).agentName;
      await route.fulfill({ status: 201, json: { expiresAt: Date.now() + 120_000 } });
      return;
    }
    if (path.endsWith("/cancel") || path === "/auth/session") {
      await route.fulfill({ status: 204 });
      return;
    }
    if (path.endsWith("/redeem")) {
      await route.fulfill({
        json: {
          accessToken: TOKEN,
          accessTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          refreshToken: REFRESH_TOKEN,
          sessionExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          sessionId: "test-device",
          userId: own.userId,
          client: "web",
          agentName,
          walletAddress: ADDRESS,
          actions: [],
        },
      });
      return;
    }
    // 设备会话只存 refresh token（ADR-0249）：恢复 / access 被拒时刷新；替身恒签回同一对，到期后拒刷新。
    if (path === "/auth/refresh") {
      if (expired) {
        await route.fulfill({ status: 401, json: { error: "SESSION_EXPIRED" } });
        return;
      }
      await route.fulfill({
        json: {
          accessToken: TOKEN,
          accessTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          refreshToken: REFRESH_TOKEN,
          sessionExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          user: own,
        },
      });
      return;
    }
    if (path.startsWith("/users/")) {
      publicReads.push(authorization);
      const target = {
        userId: "target-user",
        username: "bob",
        displayName: null,
        avatar: { kind: "preset", id: "default" },
        followerCount: following ? 1 : 0,
        followingCount: 0,
        bio: null,
        joinedAt: "2026-09-01T00:00:00Z",
      };
      await route.fulfill({ json: path === "/users/self-user" ? publicSelf() : target });
      return;
    }
    if (authorization !== `Bearer ${TOKEN}` || expired) {
      await route.fulfill({ status: 401, json: { error: "SESSION_INVALID" } });
      return;
    }
    if (path === "/me/sessions") {
      await route.fulfill({ json: { items: [] } });
      return;
    }
    if (path.startsWith("/me/blocks/")) {
      await route.fulfill({ json: { userId: path.split("/")[3], isBlocked: false } });
      return;
    }
    if (path.startsWith("/me/following/")) {
      if (method === "PUT") following = true;
      if (method === "DELETE") following = false;
      own = { ...own, followingCount: following ? 1 : 0 };
      await route.fulfill({ json: { userId: "target-user", isFollowing: following } });
      return;
    }
    if (path.startsWith("/usernames/") && path.endsWith("/availability")) {
      const candidate = path.split("/")[2];
      await route.fulfill({ json: { username: candidate, available: candidate !== "taken" } });
      return;
    }
    if (path === "/me/username") {
      const candidate = (request.postDataJSON() as { username: string }).username;
      if (candidate === "taken") {
        await route.fulfill({ status: 409, json: { error: "USERNAME_UNAVAILABLE" } });
        return;
      }
      if (own.usernameChangeAvailableAt) {
        await route.fulfill({
          status: 409,
          json: { error: "USERNAME_COOLDOWN", retryAt: own.usernameChangeAvailableAt },
        });
        return;
      }
      own = { ...own, username: candidate, usernameChangeAvailableAt: "2026-11-12T00:00:00Z" };
    }
    if (path === "/me" && method === "PATCH") {
      own = {
        ...own,
        ...(request.postDataJSON() as { displayName?: string | null }),
      };
      if (loseProfileAck) {
        loseProfileAck = false;
        await route.fulfill({ status: 503, json: { error: "SERVICE_UNAVAILABLE" } });
        return;
      }
    }
    if (path === "/me/avatar") {
      avatarVersion += 1;
      own = {
        ...own,
        avatar:
          method === "POST"
            ? { kind: "upload", url: `https://media.test/avatars/self-user/${avatarVersion}.webp` }
            : { kind: "preset", id: "default" },
      };
    }
    await route.fulfill({ json: own });
  });
  // 头像 CDN 替身：一张 1x1 PNG。
  await page.route("https://media.test/**", (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        "base64",
      ),
    }),
  );
  return {
    writes,
    publicReads,
    async approve() {
      await expect.poll(() => socket !== null).toBe(true);
      socket!.send(JSON.stringify({ status: "signed", expiresAt: Date.now() + 120_000 }));
    },
    loseNextProfileAck: () => {
      loseProfileAck = true;
    },
    expire: () => {
      expired = true;
    },
  };
}
