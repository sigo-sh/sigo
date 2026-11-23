/**
 * 私信切入点 1 的测试摆设（SIGLA-2134）：打整个 Worker 入口，两条真实 users 会话（钱包证明登录 + 设用户名），
 * 经 HTTP 调 availability / open、经 WS 连会话与收件箱，只看用户可观察到的返回值与帧。底座复用配对测试摆设。
 */
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, vi } from "vitest";

import {
  CHANNEL_DELTA_FRAME,
  CHANNEL_SYNC_FRAME,
  DM_RPC_FRAME,
  DM_RPC_RESULT_FRAME,
  INBOX_DELTA_FRAME,
  INBOX_RPC_FRAME,
  INBOX_RPC_RESULT_FRAME,
  INBOX_SYNC_FRAME,
} from "@sigla/social/contract";
import type { ChannelMessageView, InboxEntryView } from "@sigla/social/server";

import {
  app,
  call,
  clock,
  phoneLogin,
  runtime,
  SETTLE_WAIT,
  tradedWallets,
} from "../../users/testing/pairingTestKit";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展
  namespace Cloudflare {
    interface Env {
      SOCIAL_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

export interface DmUser {
  readonly userId: string;
  readonly username: string;
  /** 小写钱包地址（HL 替身按它判「有过成交」）。 */
  readonly walletAddress: string;
  readonly token: string;
}

let ulidCounter = 0;
/** 客户端 ULID（测试里只要唯一且形状合法）。 */
export function clientUlid(): string {
  ulidCounter += 1;
  return `01KS1G1A${String(Date.now()).slice(-8)}${String(ulidCounter).padStart(10, "0")}`;
}

export async function resetSocial(): Promise<void> {
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
  await env.SOCIAL_DB.batch(
    [
      "direct_conversations",
      "user_blocks",
      "user_follows",
      "user_social_counters",
      "social_settings",
      "content_appeals",
      "content_dispositions",
      "content_reports",
    ].map((table) => env.SOCIAL_DB.prepare(`DELETE FROM ${table}`)),
  );
}

/** 钱包证明登录 + 设用户名 = 一个已命名用户。`named: false` 留着不命名；`established` = 8 天前就注册且设好用户名。 */
export async function dmUser(
  options: { named?: boolean; established?: boolean; termsAccepted?: boolean } = {},
): Promise<DmUser> {
  const { token } = await phoneLogin();
  const me = await call("/me", "GET", undefined, token);
  expect(me.status).toBe(200);
  const { userId, walletAddress } = await me.json<{ userId: string; walletAddress: string }>();
  const username = "u" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  if (options.named !== false)
    expect((await call("/me/username", "PUT", { username }, token)).status).toBe(200);
  const user = { userId, username, walletAddress: walletAddress.toLowerCase(), token };
  // 私信合规（SIGLA-2147）默认已同意社区规则：绝大多数用例只想测私信本身。
  // 专测同意流程的用例传 `termsAccepted: false`。
  if (options.termsAccepted !== false)
    expect((await social("/dm/terms", "POST", undefined, token)).status).toBe(200);
  if (options.established) await backdateAccount(user, 8 * 86_400_000);
  return user;
}

/** 让这个用户的 HL 账户「有过成交」（请求门槛的另一条，SIGLA-2138）。 */
export function markTraded(user: DmUser): void {
  tradedWallets.add(user.walletAddress);
}

/** 把当前用户名的取得时刻改到 `agoMs` 之前（模拟「用户名设置满 24 小时」，SIGLA-2138）。 */
export async function backdateUsername(user: DmUser, agoMs: number): Promise<void> {
  const acquiredAt = new Date(clock.now() - agoMs).toISOString();
  await env.USER_DB.prepare(
    "UPDATE username_registry SET acquired_at = ? WHERE user_id = ? AND held_until IS NULL",
  )
    .bind(acquiredAt, user.userId)
    .run();
}

/** 把账户创建与用户名取得时刻一起改到 `agoMs` 之前（老账户：门槛与日额度都按正常档）。 */
export async function backdateAccount(user: DmUser, agoMs: number): Promise<void> {
  const past = new Date(clock.now() - agoMs).toISOString();
  await env.USER_DB.batch([
    env.USER_DB.prepare("UPDATE users SET created_at = ? WHERE user_id = ?").bind(
      past,
      user.userId,
    ),
    env.USER_DB.prepare(
      "UPDATE username_registry SET acquired_at = ? WHERE user_id = ? AND held_until IS NULL",
    ).bind(past, user.userId),
  ]);
}

export async function follow(follower: DmUser, followee: DmUser): Promise<void> {
  expect(
    (await call(`/me/following/${followee.userId}`, "PUT", undefined, follower.token)).status,
  ).toBe(200);
}

export async function block(blocker: DmUser, blocked: DmUser): Promise<void> {
  expect((await call(`/me/blocks/${blocked.userId}`, "PUT", undefined, blocker.token)).status).toBe(
    200,
  );
}

export async function unblock(blocker: DmUser, blocked: DmUser): Promise<void> {
  expect(
    (await call(`/me/blocks/${blocked.userId}`, "DELETE", undefined, blocker.token)).status,
  ).toBe(200);
}

/** 模拟对方注销（USER_DB 墓碑；注销编排 SIGLA-1925 另票）。 */
export async function deactivate(user: DmUser): Promise<void> {
  await env.USER_DB.prepare("UPDATE users SET deactivated_at = ? WHERE user_id = ?")
    .bind(new Date(clock.now()).toISOString(), user.userId)
    .run();
}

export function social(
  path: string,
  method = "GET",
  body?: unknown,
  token?: string,
  extra: Record<string, string> = {},
) {
  return app.request(
    "/api/social/v1" + path,
    {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...extra,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    runtime,
  );
}

export async function availability(user: DmUser, peer: DmUser): Promise<string> {
  const response = await social(
    `/dm/availability?peer=${peer.userId}`,
    "GET",
    undefined,
    user.token,
  );
  expect(response.status).toBe(200);
  return (await response.json<{ mode: string }>()).mode;
}

export async function openDm(user: DmUser, peer: DmUser) {
  const response = await social("/dm/open", "POST", { peer: peer.userId }, user.token);
  expect(response.status).toBe(200);
  return response.json<{
    conversationId: string;
    peerId: string;
    mode: string;
    readOnly: boolean;
    sharedGroup?: boolean;
  }>();
}

type Frame = Record<string, unknown> & { type: string };

/** 一条已接受的测试 WS：收到的帧按序留存，`next` 等某类帧，`rpc` 发请求等结果帧。 */
export class TestSocket {
  readonly frames: Frame[] = [];
  private seen = 0;
  private rpcCounter = 0;

  readonly socket: WebSocket;
  /** 服务端主动关闭时的关闭码（屏蔽断连断言用，SIGLA-2141）。 */
  readonly closed: Promise<number>;

  constructor(socket: WebSocket) {
    this.socket = socket;
    this.closed = new Promise((resolve) => {
      socket.addEventListener("close", (event) => resolve(event.code));
    });
    socket.addEventListener("message", (event) => {
      this.frames.push(JSON.parse(event.data as string) as Frame);
    });
    socket.accept();
  }

  /** 下一条（从上次取过之后）满足条件的帧。 */
  async next<T extends Frame>(predicate: (frame: Frame) => boolean): Promise<T> {
    let found: Frame | undefined;
    await vi.waitFor(() => {
      const index = this.frames.findIndex((frame, i) => i >= this.seen && predicate(frame));
      expect(index).toBeGreaterThanOrEqual(0);
      found = this.frames[index];
      this.seen = index + 1;
    }, SETTLE_WAIT);
    return found as T;
  }

  async rpc(
    method: string,
    params: unknown,
  ): Promise<{ ok: boolean; result?: unknown; error?: string; retryAfterSeconds?: number }> {
    return this.request(DM_RPC_FRAME, DM_RPC_RESULT_FRAME, method, params);
  }

  /** 收件箱列表操作（置顶 / 静音 / 清空记录，SIGLA-2140）。 */
  async inboxRpc(
    method: string,
    params: unknown,
  ): Promise<{ ok: boolean; result?: unknown; error?: string; retryAfterSeconds?: number }> {
    return this.request(INBOX_RPC_FRAME, INBOX_RPC_RESULT_FRAME, method, params);
  }

  /** 通用 RPC：发 `frameType` 帧、等同 id 的 `resultType` 结果帧（群分片 RPC 也走这里，SIGLA-2289）。 */
  async request(
    frameType: string,
    resultType: string,
    method: string,
    params: unknown,
  ): Promise<{ ok: boolean; result?: unknown; error?: string; retryAfterSeconds?: number }> {
    const id = `r${++this.rpcCounter}`;
    this.socket.send(JSON.stringify({ type: frameType, id, method, params }));
    let result: Frame | undefined;
    await vi.waitFor(() => {
      result = this.frames.find((frame) => frame.type === resultType && frame["id"] === id);
      expect(result).toBeDefined();
    }, SETTLE_WAIT);
    return result as unknown as { ok: boolean; result?: unknown; error?: string };
  }

  close(): void {
    this.socket.close();
  }
}

export function socketRequest(path: string, token: string | null) {
  return social(path, "GET", undefined, undefined, {
    Upgrade: "websocket",
    ...(token ? { "Sec-WebSocket-Protocol": `sigla.bearer, ${token}` } : {}),
  });
}

async function connect(path: string, token: string): Promise<TestSocket> {
  const response = await socketRequest(path, token);
  expect(response.status).toBe(101);
  const socket = response.webSocket;
  if (!socket) throw new Error("no websocket");
  return new TestSocket(socket);
}

export interface ChannelSyncFrameShape extends Frame {
  mode: "delta" | "reset";
  messages: ChannelMessageView[];
  version: number;
  readBoundary: number;
}

export async function connectConversation(user: DmUser, conversationId: string, since?: string) {
  const socket = await connect(
    `/dm/${conversationId}/socket${since ? `?since=${since}` : ""}`,
    user.token,
  );
  const sync = await socket.next<ChannelSyncFrameShape>(
    (frame) => frame.type === CHANNEL_SYNC_FRAME,
  );
  return { socket, sync };
}

export interface InboxFrameShape extends Frame {
  mode?: "delta" | "reset";
  rev: number;
  entries: InboxEntryView[];
}

export async function connectInbox(user: DmUser, rev?: number) {
  const socket = await connect(
    `/inbox/socket${rev === undefined ? "" : `?rev=${rev}`}`,
    user.token,
  );
  const sync = await socket.next<InboxFrameShape>((frame) => frame.type === INBOX_SYNC_FRAME);
  return { socket, sync };
}

export const isInboxDelta = (frame: Frame) => frame.type === INBOX_DELTA_FRAME;
export const isChannelDelta = (frame: Frame) => frame.type === CHANNEL_DELTA_FRAME;

export async function sendText(socket: TestSocket, body: string, messageId = clientUlid()) {
  return socket.rpc("send", { messageId, body });
}

/** 发一张分享卡片（SIGLA-2145）。 */
export async function sendCard(socket: TestSocket, card: unknown, messageId = clientUlid()) {
  return socket.rpc("send", { messageId, body: "", card });
}

/** 1×1 透明 PNG（合法魔数 + 可被本地 Images 解码）。 */
export const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

/** 上传一张私信图片：真 Worker 入口 + 私信二进制体。返回上传票据。 */
export async function uploadDmImage(
  user: DmUser,
  conversationId: string,
  bytes: Uint8Array = TINY_PNG,
): Promise<{ token: string }> {
  const response = await app.request(
    `/api/social/v1/dm/${conversationId}/media?width=1&height=1`,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + user.token,
        "Content-Type": "image/png",
      },
      body: bytes as unknown as BodyInit,
    },
    runtime,
  );
  expect(response.status).toBe(200);
  return response.json<{ token: string }>();
}

/** 读一张私信图片（会员 / 非会员都走这个入口，只差 token）。 */
export function readDmImage(
  user: DmUser,
  conversationId: string,
  messageId: string,
  position = 0,
  variant?: "full" | "thumb",
) {
  return app.request(
    `/api/social/v1/dm/${conversationId}/media/${messageId}/${position}` +
      (variant === undefined ? "" : `?variant=${variant}`),
    { headers: { Authorization: "Bearer " + user.token } },
    runtime,
  );
}
