/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 推送集成测试的共用夹具（只被 *.integration.test.ts 引用，不进 Worker bundle）。
import {
  applyD1Migrations,
  createExecutionContext,
  waitOnExecutionContext,
  type D1Migration,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, vi } from "vitest";

import type {
  BotPushIntent,
  PushIntent,
  PushKind,
  StrategyPushIntent,
} from "@sigla/notifications/contract";
import type { PushDelivery } from "@sigla/notifications/server";
import { hashUserSecret } from "@sigla/users/server";

import { createServerApp } from "../../../app";
import type { Env } from "../../../bindings";
import { notificationsRuntime } from "../notificationsServer";

export { consumeNotificationBatch, maintainNotifications } from "../consumer";

/** 推送库的主库会话（夹具直查断言用）。 */
export function notificationDatabase(target: Env): D1DatabaseSession {
  if (!target.NOTIFICATION_DB) throw new Error("NOTIFICATION_DB unbound");
  return target.NOTIFICATION_DB.withSession("first-primary");
}
/** 用例的直调入口（同 Queue consumer / cron 装配的那一份）。 */
export const acceptPushIntent = (target: Env, intent: PushIntent, now: number) =>
  notificationsRuntime(target).delivery.accept(intent, now);
export const deliverPushIntent = (target: Env, intentId: string, now: number) =>
  notificationsRuntime(target).delivery.deliver(intentId, now);
export const collectPushReceipts = (target: Env, now: number) =>
  notificationsRuntime(target).delivery.collectReceipts(now);

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展，不生成运行时 namespace
  namespace Cloudflare {
    interface Env {
      NOTIFICATION_TEST_MIGRATIONS: D1Migration[];
      USER_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const unlimited = { limit: () => Promise.resolve({ success: true }) };
export const runtime: Env = {
  ...env,
  NOTIFICATIONS_ENABLED: "true",
  NOTIFICATIONS_NETWORK: "testnet",
  NOTIFICATIONS_ORIGIN: "http://localhost:8787",
  EXPO_ACCESS_TOKEN: "test-expo-access",
  USER_LIMIT_30: unlimited,
  // 开通 fills 会唤醒共享 WS 的 NotificationStream；集成测试不连 HL，换成只应答的替身。
  NOTIFICATION_STREAM: {
    getByName: () => ({
      sync: () => Promise.resolve(),
      status: () => Promise.resolve({ connection: "idle", error: null }),
    }),
  } as unknown as NonNullable<Env["NOTIFICATION_STREAM"]>,
};
export const db = () => notificationDatabase(runtime);
const app = createServerApp();
/** 每个用例开头重置的测试时钟（`resetPushTestState`）。 */
export const clock = { now: Date.now() };

export interface Account {
  userId: string;
  wallet: string;
  token: string;
}
let accountSeq = 0;
export async function account(): Promise<Account> {
  accountSeq += 1;
  const userId = crypto.randomUUID();
  const wallet = `0x${accountSeq.toString(16).padStart(40, "0")}`;
  const token = `${accountSeq.toString(36)}`.padEnd(43, "s");
  const at = "2026-10-01T00:00:00.000Z";
  await env.USER_DB.batch([
    env.USER_DB.prepare(
      "INSERT INTO users (user_id, wallet_address, created_at, updated_at) VALUES (?,?,?,?)",
    ).bind(userId, wallet, at, at),
    env.USER_DB.prepare(
      "INSERT INTO user_sessions (session_id, access_token_hash, access_expires_at, refresh_token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?,?,?,?)",
    ).bind(
      crypto.randomUUID(),
      await hashUserSecret(token),
      "2099-01-01T00:00:00.000Z",
      await hashUserSecret(`refresh:${token}`),
      userId,
      at,
      "2099-01-01T00:00:00.000Z",
    ),
  ]);
  return { userId, wallet, token };
}
/**
 * 本账户在一部手机上的登录（带登录设备的会话，SIGLA-2261）：返回可开订阅的会话 token、会话 id 与这部手机的推送安装。
 * 开订阅时 server 按会话记下登录设备，定向投递靠它。
 */
export async function loginPhone(owner: Account) {
  const sessionId = crypto.randomUUID();
  const loginDeviceId = crypto.randomUUID();
  const target = device();
  const token = sessionId.replace(/-/g, "").padEnd(43, "p");
  const at = "2026-10-01T00:00:00.000Z";
  await env.USER_DB.batch([
    env.USER_DB.prepare(
      "INSERT INTO user_login_devices (device_id, user_id, installation_id, name, platform, system, created_at, last_seen_at) VALUES (?,?,?,?,?,?,?,?)",
    ).bind(loginDeviceId, owner.userId, target.installationId, "iPhone", "ios", "26", at, at),
    env.USER_DB.prepare(
      "INSERT INTO user_sessions (session_id, access_token_hash, access_expires_at, refresh_token_hash, user_id, device_id, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)",
    ).bind(
      sessionId,
      await hashUserSecret(token),
      "2099-01-01T00:00:00.000Z",
      await hashUserSecret(`refresh:${token}`),
      owner.userId,
      loginDeviceId,
      at,
      "2099-01-01T00:00:00.000Z",
    ),
  ]);
  return { session: { ...owner, token }, sessionId, device: target };
}
export function device(token = `ExpoPushToken[${crypto.randomUUID()}]`) {
  return { installationId: crypto.randomUUID(), token, locale: "en-US", platform: "ios" };
}
export type Device = ReturnType<typeof device>;
export async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const response = await app.request(
    `/api/notifications/v1${path}`,
    { ...init, headers: { "Content-Type": "application/json", ...init.headers } },
    runtime,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
export async function open(owner: Account, target: Device, kind: PushKind = "bot") {
  return call("/subscriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({ ...target, kind }),
  });
}
export async function opened(owner: Account, target: Device, kind: PushKind = "bot") {
  const response = await open(owner, target, kind);
  expect(response.status).toBe(201);
  return response.json<{ subscriptionId: string; managementSecret: string; kind: string }>();
}
export const managed = (id: string, secret: string, init: RequestInit = {}, suffix = "") =>
  call(`/subscriptions/${id}${suffix}`, {
    ...init,
    headers: { Authorization: `Bearer ${secret}`, ...init.headers },
  });

export function botIntent(owner: Account, overrides: Partial<BotPushIntent> = {}): BotPushIntent {
  return {
    v: 1,
    kind: "bot",
    intentId: `run-${crypto.randomUUID()}:0`,
    userId: owner.userId,
    thread: { botId: "bot-1", botName: "Risk Watch", messageId: "msg-1" },
    template: { key: "routine_hit", event: "liquidation_distance", coin: "BTC" },
    expiresAt: new Date(clock.now + 600_000).toISOString(),
    ...overrides,
  };
}
export function strategyIntent(
  owner: Account,
  overrides: Partial<StrategyPushIntent> = {},
): StrategyPushIntent {
  return {
    v: 1,
    kind: "strategy",
    intentId: `strategy:${crypto.randomUUID()}:opened:1`,
    userId: owner.userId,
    deploymentId: crypto.randomUUID(),
    scriptName: "BTC trend",
    coin: "BTC",
    notice: "opened",
    expiresAt: new Date(clock.now + 600_000).toISOString(),
    ...overrides,
  };
}
/** 生产方经 DO outbox 投进推送车道的消息体（`@sigla/durable-work` 的信封）。 */
export function outboxEnvelope(payload: unknown, topic = "bot_push") {
  return { id: crypto.randomUUID(), topic, payload, trace: null };
}

/** Queue 批次替身：每条消息的 ack / retry 记进 `acks`。 */
export function queueBatch(
  bodies: readonly unknown[],
  acks: string[] = [],
  queue = "sigla-push-txn-local",
) {
  return {
    queue,
    messages: bodies.map((body, index) => ({
      id: `m${index}`,
      body,
      attempts: 1,
      timestamp: new Date(clock.now),
      ack: () => acks.push(`m${index}`),
      retry: () => acks.push(`m${index}:retry`),
    })),
    ackAll: () => undefined,
    retryAll: () => undefined,
  } as unknown as MessageBatch<unknown>;
}

export function expoAccepts() {
  let ticket = 0;
  return vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    ticket += 1;
    return Promise.resolve(Response.json({ data: { status: "ok", id: `ticket-${ticket}` } }));
  });
}
export function sentBodies(spy: ReturnType<typeof expoAccepts>) {
  // sendExpoPush 恒以 JSON 字符串作 body。
  return spy.mock.calls.map(
    ([, init]) => JSON.parse(init?.body as string) as Record<string, unknown>,
  );
}
export const delivery = (intentId: string) =>
  db()
    .prepare("SELECT * FROM push_deliveries WHERE intent_id=?")
    .bind(intentId)
    .first<PushDelivery>();

export async function resetPushTestState(): Promise<void> {
  vi.restoreAllMocks();
  clock.now = Date.now();
  await applyD1Migrations(env.NOTIFICATION_DB, env.NOTIFICATION_TEST_MIGRATIONS);
  await applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS);
  // 资料读面的关注计数在 SOCIAL_DB（SIGLA-1933）。
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
  await db().batch(
    ["push_delivery_tickets", "push_deliveries", "push_subscriptions", "push_devices"].map(
      (table) => db().prepare(`DELETE FROM ${table}`),
    ),
  );
  await env.USER_DB.batch(
    ["username_registry", "user_sessions", "user_login_devices", "login_challenges", "users"].map(
      (table) => env.USER_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
}
