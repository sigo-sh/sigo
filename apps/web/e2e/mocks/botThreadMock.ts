import type { Page, Route, WebSocketRoute } from "@playwright/test";

/**
 * Bot 线程的确定性后端（SIGLA-1898）：users 会话（DEV_AUTO_AUTH 的 SIWE 三步 + `/me`）、`apps/bot` 的 HTTP 读面与
 * 线程 WS（`thread=2` 增量同步协议，ADR-0229）。确定性层后端钉 local（`E2E_DEV_ENV`），bot origin = `localhost:8788`。
 *
 * WS 只回线程 UI 需要的帧：`cf_agent_identity` → `sigla_thread_sync`（可延迟）→ 按需 `sigla_thread_delta`；
 * `cf_agent_stream_resume_request` 一律回 idle；`rpc loadOlder` 从「更早」那一页取。
 */

const BOT_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):8788\//;
const BOT_WS = /^ws:\/\/(localhost|127\.0\.0\.1):8788\/v1\/ws/;
// users 会话 token 形状要过客户端校验（32 字节 base64url，ADR-0249）。
const TOKEN = "b".repeat(43);
const USER_ID = "e2e-user";
const WALLET = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

export interface MockMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly parts: readonly MockPart[];
  readonly metadata?: Record<string, unknown>;
}

/** 文本 part，或任意 tool part（形态照 AI SDK：`tool-<name>` + toolCallId + state + input/output）。 */
export type MockPart =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: `tool-${string}`;
      readonly toolCallId: string;
      readonly state: string;
      readonly input?: unknown;
      readonly output?: unknown;
    };

export interface MockBot {
  readonly botId: string;
  readonly name: string;
  /** 线程最近一页（reset 推这些）。 */
  readonly messages: readonly MockMessage[];
  /** 更早的消息（`loadOlder` 从这里倒着取，正序）。 */
  readonly older?: readonly MockMessage[];
  readonly readBoundary?: string | null;
}

export interface BotThreadMockOptions {
  readonly bots: readonly MockBot[];
  /** 首帧同步延迟（模拟「已连上、同步帧还没到」那段）。 */
  readonly syncDelayMs?: number;
  /** `loadOlder` 回包延迟（测「插入前后视口不动」时先量插入前）。 */
  readonly loadOlderDelayMs?: number;
  /** 是否同时接管 users 会话（DEV_AUTO_AUTH 的 SIWE）；访客旅程由扫码登录 mock 接管，传 false。 */
  readonly usersAuth?: boolean;
}

const BASE_TIME = Date.parse("2026-10-30T00:00:00Z");

/** 第 n 条消息：长短交替（不同高度），bot 产出带进线程时刻（未读分界用）。 */
export function mockMessage(botId: string, n: number): MockMessage {
  const role = n % 2 === 0 ? "user" : "assistant";
  const lines = role === "user" ? 1 : 1 + (n % 5);
  const text = Array.from(
    { length: lines },
    (_, line) => `Message ${String(n)} line ${String(line + 1)} — BTC funding and open interest.`,
  ).join("\n\n");
  return {
    id: `${botId}-m${String(n).padStart(4, "0")}`,
    role,
    parts: [{ type: "text", text }],
    metadata: { createdAt: new Date(BASE_TIME + n * 60_000).toISOString() },
  };
}

/** 第 from 条到第 to 条（含两端）。 */
export function mockMessages(botId: string, from: number, to: number): MockMessage[] {
  const out: MockMessage[] = [];
  for (let n = from; n <= to; n++) out.push(mockMessage(botId, n));
  return out;
}

/** 第 n 条消息进线程的时刻（构造未读分界用）。 */
export function mockCreatedAt(n: number): string {
  return new Date(BASE_TIME + n * 60_000).toISOString();
}

function botView(bot: MockBot) {
  return {
    botId: bot.botId,
    name: bot.name,
    instructions: "",
    avatar: { shape: "bell", color: "amber" },
    templateKey: null,
    notificationsMuted: false,
    lastMessageAt: null,
    lastMessagePreview: null,
    unread: false,
    createdAt: "2026-10-25T00:00:00.000Z",
    updatedAt: "2026-10-25T00:00:00.000Z",
  };
}

/** users 会话（DEV_AUTO_AUTH 的 SIWE：challenge → personal_sign → session；之后 refresh 恢复）。 */
async function installUsersAuth(page: Page): Promise<void> {
  await page.routeWebSocket(/\/api\/user\/v1\/me\/sign-requests\/socket/, () => undefined);
  await page.route("**/api/user/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/user\/v1/, "");
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/auth/challenges")
      return route.fulfill({
        status: 201,
        json: {
          challengeId: "e2e-challenge",
          message: "localhost wants you to sign in",
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        },
      });
    const user = {
      userId: USER_ID,
      walletAddress: WALLET,
      displayName: null,
      avatar: { kind: "preset", id: "default" },
      createdAt: "2026-10-01T00:00:00Z",
      username: null,
      usernameChangeAvailableAt: null,
      followerCount: 0,
      followingCount: 0,
      bio: null,
      showTradingStats: true,
      discoverable: true,
    };
    // 登录与刷新签回同一对：web 只存 refresh token，恢复时先刷新（ADR-0249）。
    if (path === "/auth/session" || path === "/auth/refresh")
      return route.fulfill({
        json: {
          accessToken: TOKEN,
          accessTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          refreshToken: "R".repeat(43),
          sessionExpiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          user,
        },
      });
    if (path === "/me") return route.fulfill({ json: user });
    return route.fulfill({ status: 404, json: { error: "NOT_FOUND" } });
  });
}

/** apps/bot 的 HTTP 读面。 */
function fulfillBotRead(route: Route, path: string, bots: readonly MockBot[]) {
  if (path === "/me")
    return route.fulfill({
      json: { status: "ok", owner: { status: "active", purgeAt: null, keyFailures: [] } },
    });
  if (path === "/model-access")
    return route.fulfill({
      json: {
        mode: "byok",
        usage: { usedRatio: "0", exhausted: false, resetsAt: "2099-01-01T00:00:00.000Z" },
      },
    });
  if (path === "/bots") return route.fulfill({ json: { bots: bots.map(botView) } });
  if (path === "/profile") return route.fulfill({ json: { entries: [] } });
  if (/^\/bots\/[^/]+\/routines$/.test(path)) return route.fulfill({ json: { routines: [] } });
  if (/^\/bots\/[^/]+\/runs$/.test(path)) return route.fulfill({ json: { runs: [] } });
  if (path === "/ws-ticket") return route.fulfill({ status: 201, json: { ticket: "e2e-ticket" } });
  if (path === "/credentials")
    return route.fulfill({
      json: {
        credentials: [
          {
            id: "e2e-credential",
            provider: "deepseek",
            keyLast4: "e2e0",
            status: "ok",
            statusChangedAt: "2026-10-25T00:00:00.000Z",
            createdAt: "2026-10-25T00:00:00.000Z",
            updatedAt: "2026-10-25T00:00:00.000Z",
            balance: null,
          },
        ],
      },
    });
  if (path === "/model-slots") {
    const choice = { credentialId: "e2e-credential", modelId: "deepseek-flash" };
    return route.fulfill({ json: { slots: { chat: choice, check: choice } } });
  }
  return route.fulfill({ status: 404, json: { error: "not_found" } });
}

export interface BotThreadMock {
  /** 往某 bot 的所有开着的连接推一帧增量（按 id 替换 / 追加）。 */
  pushDelta(botId: string, messages: readonly MockMessage[]): void;
  /** 推一帧云电脑实时尾部（`sigla_computer_output`，SIGLA-2197）。 */
  pushComputerOutput(
    botId: string,
    frame: { readonly toolCallId: string; readonly seq: number; readonly chunk: string },
  ): void;
  /** `loadOlder` 被调用的次数。 */
  readonly loadOlderCalls: number;
  /** 打到 bot origin 的全部 HTTP 请求（`METHOD path`，含 OPTIONS 之外的一切）。 */
  readonly requests: readonly string[];
  /** 各连接上收到的用户发消息帧（`cf_agent_use_chat_request` 原文）。 */
  readonly chatFrames: readonly string[];
  /** 当前 bot 列表（含 `POST /bots` 新建的）。 */
  readonly bots: readonly MockBot[];
}

export async function installBotThreadMock(
  page: Page,
  options: BotThreadMockOptions,
): Promise<BotThreadMock> {
  const sockets = new Map<string, Set<WebSocketRoute>>();
  const versions = new Map<string, number>();
  let loadOlderCalls = 0;
  const bots: MockBot[] = [...options.bots];
  const requests: string[] = [];
  const chatFrames: string[] = [];
  const botOf = (botId: string | null) => bots.find((bot) => bot.botId === botId);

  if (options.usersAuth !== false) await installUsersAuth(page);

  // ── apps/bot HTTP 读面 ──
  await page.route(BOT_ORIGIN, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    // 客户端路由带版本前缀（ADR-0319 §3）：去掉 `/v1` 再按路径分派；没带的一律 404（旧路径已下线）
    const full = new URL(request.url()).pathname;
    if (!full.startsWith("/v1/"))
      return route.fulfill({ status: 404, json: { error: "NOT_FOUND" } });
    const path = full.slice("/v1".length);
    requests.push(`${request.method()} ${path}`);
    if (path === "/bots" && request.method() === "POST") {
      const input = request.postDataJSON() as { name: string };
      const created: MockBot = {
        botId: `bot-new-${String(bots.length)}`,
        name: input.name,
        messages: [],
      };
      bots.push(created);
      return route.fulfill({ status: 201, json: { bot: botView(created) } });
    }
    return fulfillBotRead(route, path, bots);
  });

  // ── 线程 WS ──
  await page.routeWebSocket(BOT_WS, (ws) => {
    const url = new URL(ws.url());
    const bot = botOf(url.searchParams.get("bot"));
    if (bot === undefined) {
      void ws.close({ code: 4404, reason: "bot_not_found" });
      return;
    }
    const open = sockets.get(bot.botId) ?? new Set<WebSocketRoute>();
    open.add(ws);
    sockets.set(bot.botId, open);
    ws.onClose(() => open.delete(ws));
    const version = versions.get(bot.botId) ?? 1;
    versions.set(bot.botId, version);
    ws.send(JSON.stringify({ type: "cf_agent_identity", name: USER_ID, agent: "bot-owner" }));
    const sync = () =>
      ws.send(
        JSON.stringify({
          type: "sigla_thread_sync",
          // 总是 reset：本 mock 不维护增量游标，客户端按服务端为准整份对账（ADR-0230 §4）
          mode: "reset",
          messages: bot.messages,
          version,
          hasOlder: (bot.older?.length ?? 0) > 0,
          readBoundary: bot.readBoundary ?? null,
        }),
      );
    if (options.syncDelayMs) setTimeout(sync, options.syncDelayMs);
    else sync();
    ws.onMessage((raw) => {
      if (String(raw).includes('"cf_agent_use_chat_request"')) chatFrames.push(String(raw));
      const frame = JSON.parse(String(raw)) as {
        type?: string;
        id?: string;
        probeId?: string;
        method?: string;
        args?: unknown[];
      };
      if (frame.type === "cf_agent_stream_resume_request")
        ws.send(
          JSON.stringify({
            type: "cf_agent_stream_resume_none",
            reason: "idle",
            probeId: frame.probeId,
          }),
        );
      if (frame.type === "rpc" && frame.method === "loadOlder") {
        loadOlderCalls += 1;
        const [beforeId, limit] = (frame.args ?? []) as [string, number];
        const all = [...(bot.older ?? []), ...bot.messages];
        const at = all.findIndex((message) => message.id === beforeId);
        const older = all.slice(Math.max(0, at - limit), Math.max(0, at));
        const reply = () =>
          ws.send(
            JSON.stringify({
              type: "rpc",
              id: frame.id,
              success: true,
              done: true,
              result: { messages: older, hasOlder: at - limit > 0 },
            }),
          );
        if (options.loadOlderDelayMs) setTimeout(reply, options.loadOlderDelayMs);
        else reply();
      }
    });
  });

  return {
    pushDelta(botId, messages) {
      const version = (versions.get(botId) ?? 1) + 1;
      versions.set(botId, version);
      for (const ws of sockets.get(botId) ?? [])
        ws.send(JSON.stringify({ type: "sigla_thread_delta", messages, version }));
    },
    pushComputerOutput(botId, frame) {
      for (const ws of sockets.get(botId) ?? [])
        ws.send(JSON.stringify({ type: "sigla_computer_output", ...frame }));
    },
    get loadOlderCalls() {
      return loadOlderCalls;
    },
    requests,
    chatFrames,
    bots,
  };
}
