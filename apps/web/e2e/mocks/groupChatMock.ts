import type { Page, WebSocketRoute } from "@playwright/test";

/**
 * 群聊曳光弹的确定性后端（SIGLA-2289）：多个浏览器会话共用一份内存「群服务器」，各页按自己的身份装 mock。
 * 只替网络边界：users 会话（DEV_AUTO_AUTH 的 SIWE + refresh + `/me`）、公开资料、`/api/social/v1/groups/*` HTTP 与分片 WS。
 * 协议形状照 `@sigla/social` 的 groupProtocol：领票 → 连分片 → hello 只给 head → RPC send → 已落库批次广播。
 * 真服务端（群 DO / 扇出分片 / D1 投影）的断言在 apps/server 的 `group.integration.test.ts`（真 workerd）。
 */

const WALLET = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const GROUP_SOCKET = /\/api\/social\/v1\/groups\/(grp_[0-9A-Z]{26})\/socket$/;

export interface MockGroupUser {
  readonly userId: string;
  readonly username: string;
  /** users 会话 token（32 字节 base64url 形状，ADR-0249）；每个会话不同。 */
  readonly token: string;
  /** 公开资料徽章（SIGLA-2312）：运营账号 = official，群消息头显示官方徽章。 */
  readonly badge?: "none" | "verified" | "official";
}

interface MockMessage {
  readonly id: string;
  readonly channelId: string;
  readonly seq: number;
  readonly senderId: string;
  readonly kind: "text";
  readonly body: string;
  readonly createdAt: string;
  readonly editedAt: null;
  readonly deletedAt: null;
}

interface MockGroup {
  readonly groupId: string;
  readonly channelId: string;
  readonly name: string;
  readonly members: Map<string, "owner" | "member">;
  readonly messages: MockMessage[];
  readonly sockets: Set<WebSocketRoute>;
}

/** 一份共享的群服务器状态（跨页 / 跨 context）。 */
export function createGroupServer() {
  const groups = new Map<string, MockGroup>();
  const users = new Map<string, MockGroupUser>();
  let counter = 0;
  const ulid = () => `01KS1G1AE2E${String(++counter).padStart(15, "0")}`;
  const viewOf = (group: MockGroup, userId: string) => ({
    groupId: group.groupId,
    name: group.name,
    origin: "user",
    visibility: "public",
    memberCount: group.members.size,
    archived: false,
    myRole: group.members.get(userId) ?? null,
    channels: [
      {
        channelId: group.channelId,
        name: "general",
        audience: "members",
        postPolicy: "everyone",
        isDefault: true,
        lastSeq: group.messages.length,
      },
    ],
  });
  return { groups, users, ulid, viewOf };
}

export type GroupServer = ReturnType<typeof createGroupServer>;

async function installUsersAuth(page: Page, server: GroupServer, user: MockGroupUser) {
  await page.routeWebSocket(/\/api\/user\/v1\/me\/sign-requests\/socket/, () => undefined);
  await page.route("**/api/user/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/user\/v1/, "");
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/auth/challenges")
      return route.fulfill({
        status: 201,
        json: {
          challengeId: `e2e-challenge-${user.userId}`,
          message: "localhost wants you to sign in",
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        },
      });
    const me = {
      userId: user.userId,
      walletAddress: WALLET,
      displayName: null,
      avatar: { kind: "preset", id: "default" },
      createdAt: "2026-10-01T00:00:00Z",
      username: user.username,
      usernameChangeAvailableAt: null,
      followerCount: 0,
      followingCount: 0,
      bio: null,
      showTradingStats: true,
      discoverable: true,
    };
    if (path === "/auth/session" || path === "/auth/refresh")
      return route.fulfill({
        json: {
          accessToken: user.token,
          accessTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          refreshToken: user.token.replace(/./g, "R").slice(0, 42) + user.token.slice(-1),
          sessionExpiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          user: me,
        },
      });
    if (path === "/me") return route.fulfill({ json: me });
    // 公开资料（群消息上的发送者名字）。
    const publicMatch = /^\/users\/([^/]+)$/.exec(path);
    const target = publicMatch?.[1] === undefined ? undefined : server.users.get(publicMatch[1]);
    if (target !== undefined)
      return route.fulfill({
        json: {
          userId: target.userId,
          username: target.username,
          displayName: null,
          avatar: { kind: "preset", id: "default" },
          followerCount: 0,
          followingCount: 0,
          bio: null,
          joinedAt: "2026-10-01T00:00:00Z",
          badge: target.badge ?? "none",
        },
      });
    return route.fulfill({ status: 404, json: { error: "NOT_FOUND" } });
  });
}

/** 给某个页装上「以 `user` 身份」访问共享群服务器的 mock。 */
export async function installGroupChatMock(page: Page, server: GroupServer, user: MockGroupUser) {
  server.users.set(user.userId, user);
  await installUsersAuth(page, server, user);
  // 侧栏的私信收件箱 WS 与 Bot 读面不在本旅程内：认领后不回任何东西（等同后端没起）。
  await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
  // 会话列表的群头拉取（SIGLA-2290）：本旅程只验群页收发，收件箱里没有群条目 → 空表。
  await page.route("**/api/social/v1/inbox/group-heads**", (route) =>
    route.fulfill({ json: { groups: [], at: new Date().toISOString() } }),
  );
  // 群页侧栏顺带拉屏蔽名单与我的申诉（SIGLA-2305 / 2311）：本旅程不验，空集即可，别让确定性层出网。
  await page.route("**/api/social/v1/me/blocks", (route) =>
    route.fulfill({ json: { userIds: [] } }),
  );
  await page.route("**/api/social/v1/appeals?**", (route) =>
    route.fulfill({ json: { appeals: [] } }),
  );
  // 系统通知通道（申诉 / 举报结果，SIGLA-2329）：本旅程不验，空页即可。
  await page.route("**/api/social/v1/notifications**", (route) =>
    route.fulfill({ json: { notifications: [], nextCursor: null, unreadCount: 0 } }),
  );
  await page.route(/^http:\/\/(localhost|127\.0\.0\.1):8788\//, (route) =>
    route.fulfill({ status: 503, json: { error: "SERVICE_UNAVAILABLE" } }),
  );

  await page.route("**/api/social/v1/groups**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/social\/v1\/groups/, "");
    const query = new URL(request.url()).searchParams;
    if (path === "" && request.method() === "POST") {
      const { name } = request.postDataJSON() as { name: string };
      const group: MockGroup = {
        groupId: `grp_${server.ulid()}`,
        channelId: `ch_${server.ulid()}`,
        name: name.trim(),
        members: new Map([[user.userId, "owner"]]),
        messages: [],
        sockets: new Set(),
      };
      server.groups.set(group.groupId, group);
      return route.fulfill({
        status: 201,
        json: { groupId: group.groupId, defaultChannelId: group.channelId },
      });
    }
    const match = /^\/(grp_[0-9A-Z]{26})(\/.*)?$/.exec(path);
    const group = match?.[1] === undefined ? undefined : server.groups.get(match[1]);
    if (group === undefined)
      return route.fulfill({ status: 404, json: { error: "GROUP_NOT_FOUND" } });
    const rest = match?.[2] ?? "";
    if (rest === "") return route.fulfill({ json: server.viewOf(group, user.userId) });
    if (rest === "/join") {
      if (!group.members.has(user.userId)) group.members.set(user.userId, "member");
      return route.fulfill({ json: { role: group.members.get(user.userId) } });
    }
    if (rest === "/connect")
      return route.fulfill({
        json: {
          ticket: `ticket.${user.userId}`,
          shard: 0,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      });
    if (rest === `/channels/${group.channelId}/messages`) {
      const before = query.get("before");
      const limit = Number(query.get("limit") ?? "50");
      const older = group.messages.filter(
        (message) => before === null || message.seq < Number(before),
      );
      const page = older.slice(-limit);
      return route.fulfill({ json: { messages: page, hasOlder: older.length > page.length } });
    }
    return route.fulfill({ status: 404, json: { error: "ROUTE_NOT_FOUND" } });
  });

  await page.routeWebSocket(GROUP_SOCKET, (ws) => {
    const groupId = GROUP_SOCKET.exec(new URL(ws.url()).pathname)?.[1] ?? "";
    const group = server.groups.get(groupId);
    if (group === undefined) {
      void ws.close({ code: 4404 });
      return;
    }
    group.sockets.add(ws);
    ws.onClose(() => group.sockets.delete(ws));
    // 连接时不下发历史：只给 head。
    ws.send(
      JSON.stringify({
        type: "sigla_group_hello",
        groupId,
        role: group.members.get(user.userId) ?? null,
        heads: [{ channelId: group.channelId, lastSeq: group.messages.length }],
        online: group.sockets.size,
      }),
    );
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw)) as {
        id: string;
        method: "send" | "watch";
        params: { clientMessageId: string; channelId: string; body: string };
      };
      const reply = (payload: Record<string, unknown>) =>
        ws.send(JSON.stringify({ type: "sigla_group_rpc_result", id: frame.id, ...payload }));
      // 正在看的频道（v1 只有默认频道）：确认即可，批次一律给全文。
      if (frame.method === "watch")
        return reply({ ok: true, result: { watching: frame.params.channelId } });
      if (!group.members.has(user.userId)) return reply({ ok: false, error: "NOT_MEMBER" });
      const existing = group.messages.find(
        (message) => message.id === frame.params.clientMessageId,
      );
      if (existing !== undefined) return reply({ ok: true, result: { message: existing } });
      const message: MockMessage = {
        id: frame.params.clientMessageId,
        channelId: group.channelId,
        seq: group.messages.length + 1,
        senderId: user.userId,
        kind: "text",
        body: frame.params.body.trim(),
        createdAt: new Date().toISOString(),
        editedAt: null,
        deletedAt: null,
      };
      // 先落库再广播。
      group.messages.push(message);
      reply({ ok: true, result: { message } });
      const batch = JSON.stringify({
        type: "sigla_group_batch",
        messages: [message],
        heads: [{ channelId: group.channelId, lastSeq: message.seq }],
      });
      for (const socket of group.sockets) socket.send(batch);
    });
  });
}
