/** 扫码配对 / 手机待签请求集成测试的共用摆设（ADR-0207，SIGLA-1701）：打整个 app，手机 = 测试 PK。 */
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { expect, vi } from "vitest";

import { generateWebSecret, pairingIdFromWebSecret } from "@sigla/users/server";

import { createServerApp } from "../../../app";
import type { Env } from "../../../bindings";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展
  namespace Cloudflare {
    interface Env {
      USER_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

/** 电脑本机出的码 + 登记后 server 定的到期时间（ADR-0207 修订 2026-11-06）。 */
export interface Pairing {
  pairingId: string;
  webSecret: string;
  expiresAt: string;
}
export interface Scan {
  scanTicket: string;
  device: { client: string; label: string; ua: string };
  agent: { address: string; name: string };
  sameNetwork: boolean;
  replace: { sessionId: string; deviceLabel: string | null; agentName: string } | null;
  noRoom: boolean;
}
export interface Redeemed {
  accessToken: string;
  sessionId: string;
  client: string;
  walletAddress: string;
  actions: unknown[];
}
export interface SessionItem {
  sessionId: string;
  client: string;
  deviceLabel: string | null;
  agentAddress: string | null;
  agentName: string | null;
  endedAt: string | null;
  agentRevokedAt: string | null;
  current: boolean;
}

/**
 * 测试时钟从真实当前时刻起算（取整到秒）：DO 的 WebSocket 视图与闹钟读的是 workerd 真实时钟，
 * 钉死一个日期会在那之后 2 分钟起让配对一律「已过期」（SIGLA-1703 修）。
 */
/**
 * 等异步收尾（RPC 回帧、outbox 投递、投影刷新）的 `vi.waitFor` 选项：默认 1 s 是在赌墙钟，机器负载一高往返就超（SIGLA-2321）。
 * 上限给到用例超时的量级，条件一成立就返回，不拖慢正常情况。
 */
export const SETTLE_WAIT = { timeout: 10_000, interval: 20 } as const;

export const START = Math.floor(Date.now() / 1000) * 1000;
let now = START;
export const clock = {
  now: () => now,
  advance(ms: number) {
    now += ms;
  },
};
export const app = createServerApp({ now: () => now });
export const permit = { limit: vi.fn(() => Promise.resolve({ success: true })) };
export const runtime: Env = {
  ...env,
  USER_AUTH_ORIGIN: "http://localhost:8787",
  USER_AUTH_CHAIN_ID: "31337",
  HYPERLIQUID_API_URL: "https://api.hyperliquid-testnet.xyz",
  NOTIFICATIONS_ENABLED: "false",
  USER_LIMIT_5: permit,
  USER_LIMIT_10: permit,
  USER_LIMIT_30: permit,
  USER_LIMIT_60: permit,
  USER_LIMIT_120: permit,
};
export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
export const SIG = { r: "0x" + "1".repeat(64), s: "0x" + "2".repeat(64), v: 27 };

export function call(
  path: string,
  method = "GET",
  body?: unknown,
  token?: string,
  extra: Record<string, string> = {},
) {
  return app.request(
    "/api/user/v1" + path,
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

export async function siwe(account: PrivateKeyAccount) {
  const response = await call("/auth/challenges", "POST", { walletAddress: account.address });
  expect(response.status).toBe(201);
  const challenge = await response.json<{ challengeId: string; message: string }>();
  return {
    challengeId: challenge.challengeId,
    signature: await account.signMessage({ message: challenge.message }),
  };
}

/** 手机：钱包证明登录拿 mobile 会话。 */
export async function phoneLogin(account = privateKeyToAccount(generatePrivateKey())) {
  const response = await call("/auth/session", "POST", await siwe(account));
  expect(response.status).toBe(200);
  const session = await response.json<{ accessToken: string }>();
  return { account, token: session.accessToken };
}

/** 原样打登记端点：`webSecret` 默认就是由它推出编号的那一把。 */
export function registerPairing(
  pairingId: string,
  body: { webSecret: string; client?: string; agentAddress?: string; agentName?: string },
  headers: Record<string, string> = { "User-Agent": UA },
) {
  return call(
    `/pairings/${pairingId}`,
    "PUT",
    {
      client: "web",
      agentAddress: "0x" + "A1".repeat(20),
      agentName: "sigla-abcdef",
      ...body,
    },
    undefined,
    headers,
  );
}

/** Web：本机出码 → 登记。 */
export async function startPairing(
  agentName = "sigla-abcdef",
  agentAddress = "0x" + "A1".repeat(20),
) {
  const webSecret = generateWebSecret();
  const pairingId = pairingIdFromWebSecret(webSecret);
  const response = await registerPairing(pairingId, { webSecret, agentName, agentAddress });
  expect(response.status).toBe(200);
  const { expiresAt } = await response.json<{ expiresAt: string }>();
  return { pairingId, webSecret, expiresAt } satisfies Pairing;
}

export async function scan(pairing: Pairing, phoneToken: string) {
  const response = await call(`/pairings/${pairing.pairingId}/scan`, "POST", {}, phoneToken);
  expect(response.status).toBe(200);
  return response.json<Scan>();
}

export async function openPairingSocket(pairing: Pairing) {
  const response = await call(
    `/pairings/${pairing.pairingId}/socket`,
    "GET",
    undefined,
    undefined,
    {
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": `sigla.pairing, ${pairing.webSecret}`,
    },
  );
  expect(response.status).toBe(101);
  expect(response.headers.get("Sec-WebSocket-Protocol")).toBe("sigla.pairing");
  const socket = response.webSocket;
  if (!socket) throw new Error("no websocket");
  const frames: Record<string, unknown>[] = [];
  socket.addEventListener("message", (event) => {
    frames.push(JSON.parse(event.data as string) as Record<string, unknown>);
  });
  socket.accept();
  await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0), SETTLE_WAIT);
  socket.close();
  return frames;
}

/** 走完一次配对，返回 Web 拿到的会话。 */
export async function pairComputer(
  phone: { account: PrivateKeyAccount; token: string },
  options: { agentName?: string; agentAddress?: string } = {},
) {
  const pairing = await startPairing(options.agentName, options.agentAddress);
  const scanned = await scan(pairing, phone.token);
  const approved = await call(
    `/pairings/${pairing.pairingId}/approve`,
    "POST",
    {
      scanTicket: scanned.scanTicket,
      ...(await siwe(phone.account)),
      actions: [{ action: { type: "approveAgent" }, nonce: 1 }],
    },
    phone.token,
  );
  return { pairing, scanned, approved };
}

export async function redeem(pairing: Pairing) {
  return call(`/pairings/${pairing.pairingId}/redeem`, "POST", { webSecret: pairing.webSecret });
}

/** 链上 `extraAgents` 替身：按 master 地址（小写）给 agent 列表；默认空 = 有空位。 */
export const chainAgents = new Map<string, { address: string; name: string }[]>();
export const MOBILE_AGENT = { address: "0x" + "01".repeat(20), name: "sigla-mobile" };
export const BOT_AGENT = { address: "0x" + "02".repeat(20), name: "sigla-bot" };
/**
 * HL `userFills` 替身：这组地址（小写）「有过成交」。私信的请求门槛用它（SIGLA-2138）——
 * 默认空 = 没成交，测试要用「交易过」这条分支时先把这个地址放进来。
 */
export const tradedWallets = new Set<string>();

/** 一笔最小 fill（只判「有没有成交」，形状按 HL `userFills` 的公开字段）。 */
const SAMPLE_FILL = {
  coin: "BTC",
  px: "100000",
  sz: "0.01",
  side: "B",
  time: 0,
  startPosition: "0",
  dir: "Open Long",
  closedPnl: "0",
  hash: "0x" + "00".repeat(32),
  oid: 1,
  crossed: true,
  fee: "0",
  tid: 1,
  user: "0x" + "00".repeat(20),
};

function stubHyperliquidInfo(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const raw = typeof init?.body === "string" ? init.body : "{}";
      const body = JSON.parse(raw) as { type?: string; user?: string };
      if (url === "https://api.hyperliquid-testnet.xyz/info") {
        const user = (body.user ?? "").toLowerCase();
        if (body.type === "extraAgents")
          return Promise.resolve(Response.json(chainAgents.get(user) ?? []));
        if (body.type === "userFills")
          return Promise.resolve(Response.json(tradedWallets.has(user) ? [SAMPLE_FILL] : []));
      }
      return Promise.resolve(new Response("unexpected fetch", { status: 599 }));
    }),
  );
}

/** 每个用例前：重置时钟、用户库与链上替身。 */
export async function resetUsers(): Promise<void> {
  chainAgents.clear();
  tradedWallets.clear();
  stubHyperliquidInfo();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  now = START;
  await applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS);
  // 资料读面的关注计数在 SOCIAL_DB（SIGLA-1933）。
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
  await env.USER_DB.batch(
    [
      "ops_access_log",
      "ops_audit",
      "operators",
      "user_favorite_operations",
      "user_favorites",
      "username_registry",
      "user_sessions",
      "login_challenges",
      "users",
    ].map((table) => env.USER_DB.prepare(`DELETE FROM ${table}`)),
  );
}
