// 外部服务 connector 曳光弹（SIGLA-2391）：Google Calendar 只读经真 Worker 入口跑全链路——authorize → 假 Google 同意 → 共用回调 →
// 落连接（默认 Read）→ 聊天里 `tool_search` 加载 → 读到日程。授权服务器与 Calendar API 是 `@sigla/bot/testing` 的替身（按真主机名经
// outboundService 拦截），协议细节（PKCE、一次性授权码、refresh 撤销）在替身里真校验。
//
// 覆盖：`state` 篡改 / 过期 / nonce 重放被拒；所有者拒绝；刷新并发只一次；401 强刷；`invalid_grant` 转 `needs_reauth` 回
// `connection_unavailable`；scope 不够；出网（跨 host 重定向、超大响应）；凭据不出现在 tool 结果、错误、日志、库里的明文。
import { createExecutionContext, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { deriveConnectStateKey, sealConnectOAuthState } from "@sigla/connectors/server";
import {
  FAKE_CALENDAR_INJECTION,
  FAKE_HUGE_CALENDAR,
  FAKE_REDIRECT_CALENDAR,
  fakeGoogleConsentUrl,
} from "@sigla/connectors/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import {
  callAs,
  installKek,
  LOCAL_TOKEN_MAC_ROOT,
  ORIGIN,
  ownerStubOf,
  upgradeAs,
  waitFor as waitForProbe,
} from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import type { Env } from "./bindings";
import worker from "./index";
import type { OwnerConnectors } from "./owner/ownerConnectors";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";
import { CONNECT_DESKTOP_SCRIPT, CONNECT_DONE_SCRIPT } from "./routes/uncontracted/connect";

const GRACE = { token: "G".repeat(43), userId: "a9a9a9a9-a9a9-4a9a-8a9a-a9a9a9a9a9a9" };
const CONNECTOR = "google_calendar";
const LIST_EVENTS = "google_calendar__list_events";

type Frame = Record<string, unknown>;

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(GRACE, path, init);
}

function stub() {
  return ownerStubOf(GRACE);
}

/** 每个用例一个独立的 Google 账号：替身状态按账号分区，用例之间互不干扰。 */
function account(label: string): string {
  return `${label}-${crypto.randomUUID().slice(0, 8)}@example.com`;
}

async function control(op: string, email: string, query: Record<string, string> = {}) {
  const url = new URL(`https://oauth2.googleapis.com/__fake/${op}`);
  url.searchParams.set("account", email);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return fetch(url, { method: op === "stats" ? "GET" : "POST" });
}

async function stats(email: string) {
  return (await control("stats", email)).json<{
    refreshCount: number;
    apiCalls: number;
    revokeCount: number;
    issuedAccess: string[];
    issuedRefresh: string[];
  }>();
}

async function createBot(name: string): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

/** staging 白名单里的 web origin：web 发起端的「已完成」页落在它下面（ADR-0302）。 */
const WEB_ORIGIN = "https://testnet.sigla.pro";

/** 发起授权的原始响应（web 带浏览器会带的 Origin）。 */
function authorizeRaw(
  body: Record<string, unknown>,
  origin: string | null = WEB_ORIGIN,
): Promise<Response> {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1/connections/${CONNECTOR}/authorize`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GRACE.token}`,
        "Content-Type": "application/json",
        ...(origin === null ? {} : { Origin: origin }),
      },
      body: JSON.stringify(body),
    }),
  );
}

async function authorize(
  bots: readonly string[],
  client: "web" | "mobile" | "desktop" = "web",
  connection?: string,
) {
  const response = await authorizeRaw({
    bots,
    client,
    ...(connection === undefined ? {} : { connection }),
  });
  expect(response.status).toBe(200);
  return response.json<{ draftId: string; authorizeUrl: string }>();
}

/** 回调落点里的完成码（web：fragment；mobile / 桌面：query）。 */
function completionCode(location: string | null): string | null {
  if (location === null) return null;
  const url = new URL(location, ORIGIN);
  return url.searchParams.get("c") ?? new URLSearchParams(url.hash.slice(1)).get("c");
}

async function review(draftId: string, code: string) {
  return call(`/connections/drafts/${draftId}/review`, { method: "POST", body: { code } });
}

async function confirm(draftId: string, code: string, alias?: string) {
  return call(`/connections/drafts/${draftId}/confirm`, {
    method: "POST",
    body: alias === undefined ? { code } : { code, alias },
  });
}

/** 所有者在假 Google 上点允许 / 拒绝 → 回调 URL（还没打回 Worker）。 */
async function consent(
  authorizeUrl: string,
  options: Parameters<typeof fakeGoogleConsentUrl>[1],
): Promise<string> {
  const response = await fetch(fakeGoogleConsentUrl(authorizeUrl, options), { redirect: "manual" });
  expect(response.status).toBe(302);
  return response.headers.get("location")!;
}

function callback(url: string): Promise<Response> {
  return exports.default.fetch(new Request(url, { redirect: "manual" }));
}

/** 同一个 Worker 入口，只把部署网络换成 mainnet（本地 / staging 的 `HL_NETWORK` 是 testnet）。 */
async function fetchOnMainnet(url: string): Promise<Response> {
  return worker.fetch(
    new Request(url, { redirect: "manual" }),
    // 测试环境的 `env` 是 wrangler 生成的绑定（SERVER 是裸 Fetcher），Worker 入口收的是换上 RPC 契约的 `Env`（同 routineWebhook 测试）。
    { ...env, HL_NETWORK: "mainnet" } as unknown as Env,
    createExecutionContext(),
  );
}

async function draft(draftId: string) {
  const response = await call(`/connections/drafts/${draftId}`);
  expect(response.status).toBe(200);
  return (await response.json<{ draft: Frame }>()).draft;
}

async function connections() {
  return (
    await (
      await call("/connections")
    ).json<{
      connections: {
        connectionId: string;
        connectorId: string;
        alias: string;
        externalAccount: string | null;
        status: string;
        writable: boolean;
        grants: { botId: string; level: string }[];
      }[];
    }>()
  ).connections;
}

/** 走完一次新账号授权（回调 → 完成码 → 确认），回连接 id。 */
async function connect(email: string, bots: readonly string[], alias?: string): Promise<string> {
  const { draftId, authorizeUrl } = await authorize(bots);
  const response = await callback(await consent(authorizeUrl, { account: email }));
  expect(response.status).toBe(302);
  const location = response.headers.get("location");
  expect(location?.startsWith(`${WEB_ORIGIN}/connect-done.html#c=`)).toBe(true);
  const code = completionCode(location);
  expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect((await confirm(draftId, code!, alias)).status).toBe(200);
  const settled = await draft(draftId);
  expect(settled).toMatchObject({ status: "active", reconnected: false, failure: null });
  return String(settled["connectionId"]);
}

/** 在所有者 DO 里直接跑 connector tool（测凭据 / 出网行为；聊天全链路另有用例）。 */
function runTool(botId: string, name: string, input: unknown, source: "user" | "routine" = "user") {
  return runInDurableObject(stub(), (instance) =>
    (kernelOf(instance) as unknown as { connectors: OwnerConnectors }).connectors.runTool({
      botId,
      name,
      input,
      source,
      toolCallId: crypto.randomUUID(),
    }),
  );
}

const TODAY = new Date();
TODAY.setUTCHours(0, 0, 0, 0);
const WINDOW = {
  timeMin: TODAY.toISOString(),
  timeMax: new Date(TODAY.getTime() + 86_400_000).toISOString(),
};

async function cleanOwner() {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
  });
}

beforeAll(installKek);

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("connectors");
});

afterEach(cleanOwner);

describe("授权流（ADR-0289 §4 / ADR-0295 §5 §6）", () => {
  it("Add 段列出 Google Calendar；授权后落连接、勾选的 bot 默认 Read、没勾的 Off；Add 段不再列它", async () => {
    const picked = await createBot("Picked");
    const skipped = await createBot("Skipped");
    const before = await (await call("/connectors")).json<{ connectors: Frame[] }>();
    expect(before.connectors).toEqual([
      {
        connectorId: CONNECTOR,
        title: "Google Calendar",
        provider: "Google",
        method: "oauth",
        connected: 0,
        limit: 5,
      },
      // Google Drive（SIGLA-2401，本环境配了 Picker，见 drive.integration.test.ts）。
      {
        connectorId: "google_drive",
        title: "Google Drive",
        provider: "Google",
        method: "oauth",
        connected: 0,
        limit: 5,
      }, // 本地环境同时配了 Notion（远端 MCP，SIGLA-2399，假服务器见 notion.integration.test.ts）。
      {
        connectorId: "notion",
        title: "Notion",
        provider: "Notion",
        method: "oauth",
        connected: 0,
        limit: 5,
      },
      // 与 Telegram（账号绑定，SIGLA-2400，见 telegram.integration.test.ts）。
      {
        connectorId: "telegram",
        title: "Telegram",
        provider: "Telegram",
        method: "link",
        connected: 0,
        limit: 5,
      },
    ]);

    const email = account("trader");
    const { draftId, authorizeUrl } = await authorize([picked]);
    expect(await draft(draftId)).toMatchObject({ status: "pending", connectionId: null });
    const url = new URL(authorizeUrl);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/v1/connect/callback`);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("scope")).toBe(
      "openid email https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.readonly",
    );
    // state 是不透明的密文：所有者 id、草稿 id 都不在授权 URL 上。
    expect(authorizeUrl).not.toContain(GRACE.userId);
    expect(authorizeUrl).not.toContain(draftId);

    const done = await callback(await consent(authorizeUrl, { account: email }));
    expect(done.status).toBe(302);
    const page = await exports.default.fetch(new Request(`${ORIGIN}/v1/connect/done`));
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");

    // 新账号停在待确认（ADR-0302）：轮询看不到账号，连接还没落。
    expect(await draft(draftId)).toMatchObject({
      status: "confirming",
      connectionId: null,
      externalAccount: null,
      alias: null,
    });
    expect((await connections()).map((item) => item.connectorId)).toEqual(["hl"]);
    const code = completionCode(done.headers.get("location"))!;
    const reviewed = await review(draftId, code);
    expect(reviewed.status).toBe(200);
    expect((await reviewed.json<{ draft: Frame }>()).draft).toMatchObject({
      status: "confirming",
      externalAccount: email,
      alias: email.split("@")[0],
    });
    expect((await confirm(draftId, code)).status).toBe(200);

    const settled = await draft(draftId);
    expect(settled).toMatchObject({ status: "active", reconnected: false });
    const calendar = (await connections()).find((item) => item.connectorId === CONNECTOR);
    expect(calendar).toMatchObject({
      connectionId: settled["connectionId"],
      alias: email.split("@")[0],
      externalAccount: email,
      status: "active",
    });
    expect(calendar?.grants).toEqual(
      expect.arrayContaining([
        { botId: picked, level: "read", writeMode: "ask" },
        { botId: skipped, level: "off", writeMode: "ask" },
      ]),
    );
    expect((await (await call("/connectors")).json<{ connectors: Frame[] }>()).connectors).toEqual([
      {
        connectorId: CONNECTOR,
        title: "Google Calendar",
        provider: "Google",
        method: "oauth",
        connected: 1,
        limit: 5,
      }, // 本地环境同时配了 Drive（SIGLA-2401）、Notion（远端 MCP，SIGLA-2399）与 Telegram（账号绑定，SIGLA-2400）。
      expect.objectContaining({ connectorId: "google_drive", connected: 0 }),
      expect.objectContaining({ connectorId: "notion", connected: 0 }),
      expect.objectContaining({ connectorId: "telegram", method: "link", connected: 0 }),
    ]);
    // Calendar 有写 tool（SIGLA-2394）：可给 Write，但连接只有读 scope，开写要先增量授权（externalWrite.integration.test.ts）。
    expect(calendar).toMatchObject({ writable: true });
  });

  it("同一 Google 账号再授权：写回同一连接（reconnected），授予不变", async () => {
    const bot = await createBot("Scout");
    const email = account("again");
    const first = await connect(email, [bot]);
    const { draftId, authorizeUrl } = await authorize([]);
    const done = await callback(await consent(authorizeUrl, { account: email }));
    // 同一账号回调即落、不经待确认，落点不带完成码。
    expect(done.headers.get("location")).toBe(`${WEB_ORIGIN}/connect-done.html`);
    expect(await draft(draftId)).toMatchObject({
      status: "active",
      connectionId: first,
      reconnected: true,
      externalAccount: email,
      alias: email.split("@")[0],
    });
    expect((await connections()).filter((item) => item.connectorId === CONNECTOR)).toHaveLength(1);
  });

  it("所有者在同意页拒绝 → 草稿 failed / denied，什么连接都不落", async () => {
    const { draftId, authorizeUrl } = await authorize([]);
    const response = await callback(
      await consent(authorizeUrl, { account: account("deny"), decision: "deny" }),
    );
    expect(response.status).toBe(302);
    expect(await draft(draftId)).toMatchObject({ status: "failed", failure: "denied" });
    expect((await connections()).map((item) => item.connectorId)).toEqual(["hl"]);
  });

  it("nonce 重放：同一回调打第二次 → 400，连接不变", async () => {
    const { draftId, authorizeUrl } = await authorize([]);
    const url = await consent(authorizeUrl, { account: account("replay") });
    expect((await callback(url)).status).toBe(302);
    const replay = await callback(url);
    expect(replay.status).toBe(400);
    expect(await replay.text()).toContain("already been used");
    expect(await draft(draftId)).toMatchObject({ status: "confirming" });
  });

  it("state 篡改 / 缺失 / 过期 → 400，不进所有者 DO", async () => {
    const { draftId, authorizeUrl } = await authorize([]);
    const url = new URL(await consent(authorizeUrl, { account: account("tamper") }));
    const sealed = url.searchParams.get("state")!;
    const tampered = new URL(url);
    tampered.searchParams.set("state", `${sealed.slice(0, -4)}AAAA`);
    expect((await callback(tampered.toString())).status).toBe(400);
    const missing = new URL(url);
    missing.searchParams.delete("state");
    expect((await callback(missing.toString())).status).toBe(400);
    // 草稿没被消费：原 URL 仍能完成。
    expect(await draft(draftId)).toMatchObject({ status: "pending" });

    // 过期：用同一 token MAC 根派生的 key 封一个已过期的 state。
    const expired = new URL(url);
    expired.searchParams.set(
      "state",
      await sealConnectOAuthState(await deriveConnectStateKey(LOCAL_TOKEN_MAC_ROOT), {
        ownerId: GRACE.userId,
        draftId,
        nonce: "A".repeat(43),
        issuer: "https://accounts.google.com",
        client: "web",
        connectorId: CONNECTOR,
        expiresAt: Date.now() - 1,
      }),
    );
    const response = await callback(expired.toString());
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("expired");
    expect((await callback(url.toString())).status).toBe(302);
  });

  it("回调落点按 state 里的发起端：mobile 回 App scheme、desktop 回带 app=desktop 的已完成页、web 回发起页 origin，新账号都带完成码", async () => {
    const mobile = await authorize([], "mobile");
    const toApp = await callback(
      await consent(mobile.authorizeUrl, { account: account("mobile") }),
    );
    expect(toApp.status).toBe(302);
    const appLocation = toApp.headers.get("location")!;
    // 本地 / staging 是 testnet：mobile 回 Sigla Testnet App 的 scheme（ADR-0303 §3），不落进 mainnet App。
    expect(appLocation).toMatch(/^sigla-testnet:\/\/connections\/done\?c=[A-Za-z0-9_-]{43}$/);
    expect(await draft(mobile.draftId)).toMatchObject({ status: "confirming" });

    const desktop = await authorize([], "desktop");
    const toPage = await callback(
      await consent(desktop.authorizeUrl, { account: account("desktop") }),
    );
    const pageLocation = toPage.headers.get("location")!;
    expect(pageLocation).toMatch(/^\/v1\/connect\/done\?app=desktop&c=[A-Za-z0-9_-]{43}$/);
    // 落点不看 URL 参数：给 web 发起端的回调硬塞 `app=desktop` 也只回 web 落点。
    const web = await authorize([]);
    const tampered = new URL(await consent(web.authorizeUrl, { account: account("web") }));
    tampered.searchParams.set("app", "desktop");
    expect((await callback(tampered.toString())).headers.get("location")).toMatch(
      /^https:\/\/testnet\.sigla\.pro\/connect-done\.html#c=/,
    );

    const page = await exports.default.fetch(new Request(`${ORIGIN}${pageLocation}`));
    const html = await page.text();
    // 本地 / staging 是 testnet：桌面 scheme `sigla-testnet`；链接只带完成码，不带任何连接信息。
    expect(html).toContain(
      `href="sigla-testnet://connections/done?c=${completionCode(pageLocation)!}"`,
    );
    expect(html).toContain(CONNECT_DESKTOP_SCRIPT);
    // 坏码不进链接。
    const bad = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/connect/done?app=desktop&c=%22%3E%3Cscript%3E`),
    );
    expect(await bad.text()).toContain('href="sigla-testnet://connections/done"');
    const csp = page.headers.get("content-security-policy") ?? "";
    for (const script of [CONNECT_DESKTOP_SCRIPT, CONNECT_DONE_SCRIPT]) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
      const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
      expect(csp).toContain(`'sha256-${hash}'`);
    }
  });

  it("App 回跳 scheme 按 bot 部署网络（ADR-0303 §3）：mainnet 部署 mobile 回 sigla://、桌面已完成页开 sigla://", async () => {
    const mobile = await authorize([], "mobile");
    const toApp = await fetchOnMainnet(
      await consent(mobile.authorizeUrl, { account: account("mobile-mainnet") }),
    );
    expect(toApp.status).toBe(302);
    expect(toApp.headers.get("location")).toMatch(
      /^sigla:\/\/connections\/done\?c=[A-Za-z0-9_-]{43}$/,
    );

    const page = await fetchOnMainnet(`${ORIGIN}/v1/connect/done?app=desktop`);
    expect(await page.text()).toContain('href="sigla://connections/done"');
  });

  it("web 发起端必须带白名单里的 Origin（完成码不能被引到别的页面）", async () => {
    expect((await authorizeRaw({ bots: [], client: "web" }, null)).status).toBe(400);
    expect((await authorizeRaw({ bots: [], client: "web" }, "https://evil.example")).status).toBe(
      400,
    );
    // 非 web 发起端不看 Origin。
    expect((await authorizeRaw({ bots: [], client: "mobile" }, null)).status).toBe(200);
  });

  it("草稿有结论即推给所有者在连的线程连接（只带草稿 id，SIGLA-2392）", async () => {
    const botId = await createBot("Watcher");
    const ws = await upgradeAs(GRACE, botId);
    if (typeof ws === "number") throw new Error(`upgrade failed: ${String(ws)}`);
    const frames: Frame[] = [];
    ws.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
    ws.accept();
    try {
      const { draftId, authorizeUrl } = await authorize([], "mobile");
      await callback(await consent(authorizeUrl, { account: account("push") }));
      const pushed = await waitForProbe(
        () => frames.find((frame) => frame["type"] === "sigla_connection_draft"),
        5_000,
        20,
      );
      expect(pushed).toEqual({ type: "sigla_connection_draft", draftId });
    } finally {
      ws.close(1000);
    }
  });

  it("草稿取消后回调被拒；未知 connector / 不在的 bot → 404", async () => {
    const { draftId, authorizeUrl } = await authorize([]);
    expect((await call(`/connections/drafts/${draftId}`, { method: "DELETE" })).status).toBe(204);
    expect(
      (await callback(await consent(authorizeUrl, { account: account("cancel") }))).status,
    ).toBe(400);
    const unknown = await call("/connections/gmail/authorize", {
      method: "POST",
      body: { bots: [], client: "mobile" },
    });
    expect(unknown.status).toBe(404);
    const strayBot = await call(`/connections/${CONNECTOR}/authorize`, {
      method: "POST",
      body: { bots: [crypto.randomUUID()], client: "mobile" },
    });
    expect(strayBot.status).toBe(404);
  });
});

describe("聊天曳光弹：连接 Calendar → 默认 Read → tool_search 加载 → 读到日程", () => {
  it("tool_search 名单里有 Calendar；加载后读到今天的会；标题按 (c) 包装并给 Run 记污染来源", async () => {
    await call("/credentials", {
      method: "POST",
      body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
    });
    const bot = await createBot("Assistant");
    const email = account("chat");
    await connect(email, [bot]);

    const ticket = await call("/ws-ticket", { method: "POST", body: { bot } });
    const { ticket: value } = await ticket.json<{ ticket: string }>();
    const upgrade = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/ws?bot=${bot}&ticket=${value}`, {
        headers: { Upgrade: "websocket" },
      }),
    );
    const ws = upgrade.webSocket!;
    const frames: Frame[] = [];
    ws.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
    ws.accept();
    const until = async <T>(probe: () => T | undefined | false) => {
      for (let attempt = 0; attempt < 300; attempt += 1) {
        const found = probe();
        if (found !== undefined && found !== false) return found;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error("timed out");
    };
    await until(() => frames.some(isThreadFrame));
    const input = { ...WINDOW, detail: "titles" };
    ws.send(
      JSON.stringify({
        type: "cf_agent_use_chat_request",
        id: "r1",
        init: {
          method: "POST",
          body: JSON.stringify({
            trigger: "submit-message",
            messages: [
              {
                id: "m-r1",
                role: "user",
                parts: [
                  {
                    type: "text",
                    text: `What meetings do I have today? [tool:tool_search@{"query":"calendar meetings today"}] [tool:${LIST_EVENTS}@${JSON.stringify(input)}]`,
                  },
                ],
              },
            ],
            sessionToken: GRACE.token,
          }),
        },
      }),
    );
    await until(() =>
      frames.find(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === "r1" &&
          frame["done"] === true,
      ),
    );
    const parts = await until(() => {
      const thread = mergedThread(frames);
      const all = thread.flatMap((message) => (message["parts"] as Frame[] | undefined) ?? []);
      return all.some(
        (part) => part["type"] === `tool-${LIST_EVENTS}` && part["output"] !== undefined,
      )
        ? all
        : undefined;
    });
    ws.close(1000);

    const search = parts.find((part) => part["type"] === "tool-tool_search");
    expect(JSON.stringify(search?.["output"])).toContain(LIST_EVENTS);
    const output = parts.find((part) => part["type"] === `tool-${LIST_EVENTS}`)?.["output"] as {
      connector: string;
      events: { eventId: string; title: string; busy: boolean; selfResponse: string | null }[];
    };
    expect(output.connector).toBe(CONNECTOR);
    expect(output.events.map((event) => event.eventId)).toEqual([
      "standup20261114",
      "review20261114",
      "declined20261114",
    ]);
    expect(output.events[0]?.title).toContain("Trading desk standup");
    expect(output.events[0]?.title).toMatch(/untrusted/);

    const { runs, loaded } = await runInDurableObject(stub(), (_i, state) => {
      const db = createOwnerStores(state.storage);
      return { runs: db.runs.listByBot(bot, 5), loaded: db.loadedTools.list(bot) };
    });
    expect(loaded).toContain(LIST_EVENTS);
    expect(runs[0]?.taintSources).toEqual([
      expect.objectContaining({ kind: "connector", connector: CONNECTOR }),
    ]);
    const issued = await stats(email);
    const serialized = JSON.stringify(parts);
    for (const token of [...issued.issuedAccess, ...issued.issuedRefresh]) {
      expect(serialized).not.toContain(token);
    }
  });
});

describe("凭据与刷新（ADR-0289 §6）", () => {
  it("时间窗内的读：只回 (a)(b)；get_event 的描述里的注入被包装；free/busy 去掉有空型与已拒绝的", async () => {
    const bot = await createBot("Reader");
    await connect(account("reader"), [bot]);
    const times = await runTool(bot, LIST_EVENTS, WINDOW);
    expect(times.errorCode).toBeNull();
    expect(times.taintSources).toEqual([]);
    expect(JSON.stringify(times.output)).not.toContain("Trading desk standup");

    const event = await runTool(bot, "google_calendar__get_event", { eventId: "review20261114" });
    const detail = (event.output as { event: { description: string; attendees: Frame[] } }).event;
    expect(detail.description).toContain(FAKE_CALENDAR_INJECTION.slice(0, 20));
    expect(detail.description).toMatch(/^<<<untrusted_content id="[^"]+">>>/);
    expect(detail.attendees).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ email: "bob@example.com", organizer: true }),
      ]),
    );

    const busy = await runTool(bot, "google_calendar__get_free_busy", {
      ...WINDOW,
      calendarIds: ["primary", "macro@group.calendar.google.com", "nope@example.com"],
    });
    expect(busy.output).toMatchObject({
      busy: [
        { start: new Date(TODAY.getTime() + 2 * 3_600_000).toISOString() },
        { start: new Date(TODAY.getTime() + 6 * 3_600_000).toISOString() },
      ],
      unavailableCalendars: ["nope@example.com"],
    });
  });

  it("access token 临近到期：并发调用只刷新一次（single-flight），落库代际 +1", async () => {
    const bot = await createBot("Burst");
    const email = account("burst");
    // 授权时就只给 60 s：取 token 前即落在 5 分钟主动刷新窗口内。
    await control("config", email, { accessTtl: "60", refreshDelayMs: "100" });
    const connectionId = await connect(email, [bot]);
    // 刷新换来的 token 给足时长：负载下五个调用摊开、刷新完才到的那个看到的是新 token，不再被 60 s 窗口逼着再刷一次
    //（重叠的调用仍在 100 ms 刷新延迟里共用同一次，SIGLA-2321）
    await control("config", email, { accessTtl: "3600" });
    const results = await Promise.all(
      Array.from({ length: 5 }, () => runTool(bot, "google_calendar__list_calendars", {})),
    );
    expect(results.map((result) => result.errorCode)).toEqual([null, null, null, null, null]);
    expect((await stats(email)).refreshCount).toBe(1);
    const generation = await runInDurableObject(
      stub(),
      (_i, state) =>
        createOwnerStores(state.storage).connectionSecrets.get(connectionId)?.generation,
    );
    expect(generation).toBe(2);
  });

  it("上游 401（token 被作废）→ 强刷一次后成功；refresh 被撤销 → needs_reauth，tool 回 connection_unavailable", async () => {
    const bot = await createBot("Revoked");
    const email = account("revoked");
    await connect(email, [bot]);
    await control("expire", email);
    expect((await runTool(bot, "google_calendar__list_calendars", {})).errorCode).toBeNull();
    expect((await stats(email)).refreshCount).toBe(1);

    await control("revoke", email);
    const failed = await runTool(bot, "google_calendar__list_calendars", {});
    expect(failed.output).toMatchObject({ error: "connection_unavailable" });
    expect((await connections()).find((item) => item.connectorId === CONNECTOR)?.status).toBe(
      "needs_reauth",
    );
    // 已判失效：之后的调用不再碰授权服务器。
    const before = (await stats(email)).refreshCount;
    expect((await runTool(bot, "google_calendar__list_calendars", {})).errorCode).toBe(
      "connection_unavailable",
    );
    expect((await stats(email)).refreshCount).toBe(before);
  });

  it("所有者在同意页取消勾选日程 scope → 连接照落，tool 回 connection_needs_scope、不发请求", async () => {
    const bot = await createBot("Partial");
    const email = account("partial");
    const { draftId, authorizeUrl } = await authorize([bot]);
    const done = await callback(
      await consent(authorizeUrl, {
        account: email,
        scopes: ["https://www.googleapis.com/auth/calendar.calendarlist.readonly"],
      }),
    );
    expect((await confirm(draftId, completionCode(done.headers.get("location"))!)).status).toBe(
      200,
    );
    const result = await runTool(bot, LIST_EVENTS, WINDOW);
    expect(result.errorCode).toBe("connection_needs_scope");
    expect((await stats(email)).apiCalls).toBe(0);
  });

  it("凭据不出现在 tool 结果、错误、日志，库里只有密文", async () => {
    const logs: string[] = [];
    const capture = (...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    };
    const spies = [
      vi.spyOn(console, "log").mockImplementation(capture),
      vi.spyOn(console, "warn").mockImplementation(capture),
      vi.spyOn(console, "error").mockImplementation(capture),
    ];
    try {
      const bot = await createBot("Leak");
      const email = account("leak");
      const connectionId = await connect(email, [bot]);
      const outputs = [
        await runTool(bot, LIST_EVENTS, { ...WINDOW, detail: "titles" }),
        await runTool(bot, LIST_EVENTS, { ...WINDOW, calendarId: FAKE_REDIRECT_CALENDAR }),
      ];
      await control("revoke", email);
      outputs.push(await runTool(bot, "google_calendar__list_calendars", {}));
      const issued = await stats(email);
      const secretRow = await runInDurableObject(stub(), (_i, state) =>
        state.storage.sql
          .exec<Record<string, SqlStorageValue>>(
            "SELECT * FROM conn_connection_secrets WHERE connection_id = ?",
            connectionId,
          )
          .toArray(),
      );
      const haystack = [
        JSON.stringify(outputs),
        logs.join("\n"),
        secretRow.map((row) =>
          Object.values(row)
            .map((value) =>
              value instanceof ArrayBuffer ? new TextDecoder().decode(value) : String(value),
            )
            .join("|"),
        ),
      ].join("\n");
      expect(issued.issuedAccess.length).toBeGreaterThan(0);
      for (const token of [...issued.issuedAccess, ...issued.issuedRefresh]) {
        expect(haystack).not.toContain(token);
      }
      expect(haystack).not.toContain("fake-google-client-secret");
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("出网边界（ADR-0288 §8）", () => {
  it("跨 host 重定向拒、超 5 MB 响应拒：都回 connector_unavailable，连接保持 active", async () => {
    const bot = await createBot("Egress");
    await connect(account("egress"), [bot]);
    const redirected = await runTool(bot, LIST_EVENTS, {
      ...WINDOW,
      calendarId: FAKE_REDIRECT_CALENDAR,
    });
    expect(redirected.output).toMatchObject({
      error: "connector_unavailable",
      message: "the service redirected to another host",
    });
    const huge = await runTool(bot, LIST_EVENTS, { ...WINDOW, calendarId: FAKE_HUGE_CALENDAR });
    expect(huge.output).toMatchObject({
      error: "connector_unavailable",
      message: "the service response was too large",
    });
    expect((await connections()).find((item) => item.connectorId === CONNECTOR)?.status).toBe(
      "active",
    );
  });

  it("令牌桶（KV connectors.rateLimit）耗尽 → connector_rate_limited", async () => {
    await env.BOT_CONFIG.put(
      "connectors",
      JSON.stringify({ v: 1, rateLimit: { burst: 1, perMinute: 1 } }),
    );
    const bot = await createBot("Limited");
    await connect(account("limited"), [bot]);
    expect((await runTool(bot, "google_calendar__list_calendars", {})).errorCode).toBeNull();
    expect((await runTool(bot, "google_calendar__list_calendars", {})).errorCode).toBe(
      "connector_rate_limited",
    );
  });
});

/** 开一条线程连接发一句话，等这轮结束，回线程里全部 part（多连接 / Reconnect 卡的聊天侧断言用）。 */
async function ask(bot: string, id: string, text: string): Promise<Frame[]> {
  const ticket = await call("/ws-ticket", { method: "POST", body: { bot } });
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const upgrade = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${bot}&ticket=${value}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  const ws = upgrade.webSocket!;
  const frames: Frame[] = [];
  ws.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
  ws.accept();
  try {
    await waitForProbe(() => frames.some(isThreadFrame) || undefined, 15_000, 50);
    ws.send(
      JSON.stringify({
        type: "cf_agent_use_chat_request",
        id,
        init: {
          method: "POST",
          body: JSON.stringify({
            trigger: "submit-message",
            messages: [{ id: `m-${id}`, role: "user", parts: [{ type: "text", text }] }],
            sessionToken: GRACE.token,
          }),
        },
      }),
    );
    await waitForProbe(
      () =>
        frames.find(
          (frame) =>
            frame["type"] === "cf_agent_use_chat_response" &&
            frame["id"] === id &&
            frame["done"] === true,
        ),
      15_000,
      50,
    );
    return await waitForProbe(
      () => {
        const parts = mergedThread(frames).flatMap(
          (message) => (message["parts"] as Frame[] | undefined) ?? [],
        );
        return parts.some((part) => part["type"] === "text") ? parts : undefined;
      },
      15_000,
      50,
    );
  } finally {
    ws.close(1000);
  }
}

function loadTools(bot: string, tools: readonly string[]) {
  return runInDurableObject(stub(), (_i, state) => {
    createOwnerStores(state.storage).loadedTools.apply(bot, { add: [...tools], remove: [] });
  });
}

const LIST_CALENDARS = "google_calendar__list_calendars";

describe("待确认与完成码（ADR-0302：授权流绑回发起端）", () => {
  it("授权链接被转给别人：发起端拿不到完成码就看不到账号、确认不了，草稿过期后什么都不落；错码 404", async () => {
    const { draftId, authorizeUrl } = await authorize([]);
    // 别人（受害者）在自己的浏览器里同意：完成码落在受害者那一端的落点，发起端（这里的 API 调用方）手里没有。
    await callback(await consent(authorizeUrl, { account: account("victim") }));
    expect(await draft(draftId)).toMatchObject({ status: "confirming", externalAccount: null });
    const wrong = "x".repeat(43);
    expect((await review(draftId, wrong)).status).toBe(404);
    expect((await confirm(draftId, wrong)).status).toBe(404);
    expect((await confirm(draftId, "short")).status).toBe(400);
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connection_drafts SET expires_at = ? WHERE draft_id = ?",
        new Date(Date.now() - 1000).toISOString(),
        draftId,
      );
    });
    expect(await draft(draftId)).toMatchObject({ status: "expired" });
    expect((await connections()).map((item) => item.connectorId)).toEqual(["hl"]);
  });

  it("取消待确认的草稿：暂存凭据删掉并请 Google 撤销；之后完成码作废", async () => {
    const email = account("cancelled");
    const { draftId, authorizeUrl } = await authorize([]);
    const done = await callback(await consent(authorizeUrl, { account: email }));
    const code = completionCode(done.headers.get("location"))!;
    expect((await call(`/connections/drafts/${draftId}`, { method: "DELETE" })).status).toBe(204);
    expect((await stats(email)).revokeCount).toBe(1);
    expect((await confirm(draftId, code)).status).toBe(404);
    expect((await connections()).map((item) => item.connectorId)).toEqual(["hl"]);
  });

  it("确认时别名被占 → 409 草稿不动；改个别名再确认即落；别名形状不对 → 400", async () => {
    const taken = await connect(account("first"), [], "work");
    expect(taken).toBeTruthy();
    const { draftId, authorizeUrl } = await authorize([]);
    const done = await callback(await consent(authorizeUrl, { account: account("second") }));
    const code = completionCode(done.headers.get("location"))!;
    const clash = await confirm(draftId, code, "work");
    expect(clash.status).toBe(409);
    expect(await clash.json()).toEqual({ error: "ALIAS_TAKEN" });
    expect((await confirm(draftId, code, "Work Account")).status).toBe(400);
    expect((await confirm(draftId, code, "personal")).status).toBe(200);
    expect(
      (await connections()).filter((item) => item.connectorId === CONNECTOR).map((c) => c.alias),
    ).toEqual(["work", "personal"]);
  });
});

describe("多账号与别名（ADR-0289 §9 / ADR-0294 §8）", () => {
  it("两个 Google 账号：connection 必填无默认、按别名选连接、外壳带 connection；只授予一个时不需要", async () => {
    const bot = await createBot("Multi");
    const work = await connect(account("work"), [bot], "work");
    await connect(account("home"), [bot], "home");
    const catalog = await (await call("/connectors")).json<{ connectors: Frame[] }>();
    expect(catalog.connectors).toContainEqual(
      expect.objectContaining({ connectorId: CONNECTOR, connected: 2, limit: 5 }),
    );

    const missing = await runTool(bot, LIST_CALENDARS, {});
    expect(missing.output).toEqual({
      error: "invalid_input",
      message: "connection: required, one of work, home",
    });
    expect((await runTool(bot, LIST_CALENDARS, { connection: "nope" })).errorCode).toBe(
      "invalid_input",
    );
    const chosen = await runTool(bot, LIST_CALENDARS, { connection: "home" });
    expect(chosen.errorCode).toBeNull();
    expect(chosen.output).toMatchObject({ connector: CONNECTOR, connection: "home" });

    // 只授予 work：一个连接，入参不用（也不认）connection，外壳不带。
    const homeId = (await connections()).find((item) => item.alias === "home")!.connectionId;
    await call(`/connections/${homeId}/grants/${bot}`, { method: "PUT", body: { level: "off" } });
    const single = await runTool(bot, LIST_CALENDARS, {});
    expect(single.errorCode).toBeNull();
    expect(single.output).not.toHaveProperty("connection");
    expect(work).toBeTruthy();
  });

  it("交给模型的入参 schema：两个连接时注入必填 `connection` 枚举（无默认），一个时不注入", async () => {
    await call("/credentials", {
      method: "POST",
      body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
    });
    const bot = await createBot("Schema");
    await connect(account("alpha"), [bot], "alpha");
    await loadTools(bot, [LIST_CALENDARS]);
    const single = await ask(bot, "s1", `[schema:${LIST_CALENDARS}]`);
    const singleText = JSON.stringify(single.filter((part) => part["type"] === "text"));
    expect(singleText).toContain("Schema: ");
    expect(singleText).not.toContain("connection");

    await connect(account("beta"), [bot], "beta");
    const multi = await ask(bot, "s2", `[schema:${LIST_CALENDARS}]`);
    const text = String(multi.filter((part) => part["type"] === "text").at(-1)?.["text"] ?? "");
    const schema = JSON.parse(text.slice("Schema: ".length)) as {
      properties: Record<string, { enum?: string[]; default?: unknown }>;
      required: string[];
    };
    expect(schema.properties["connection"]).toMatchObject({ enum: ["alpha", "beta"] });
    expect(schema.properties["connection"]).not.toHaveProperty("default");
    expect(schema.required).toContain("connection");
  });

  it("同一 connector 到上限（KV 可调）→ 发起授权 409；目录写明已用 / 上限", async () => {
    await env.BOT_CONFIG.put("connectors", JSON.stringify({ v: 1, maxConnectionsPerConnector: 1 }));
    await connect(account("only"), []);
    const full = await authorizeRaw({ bots: [], client: "web" });
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: "CONNECTION_LIMIT" });
    const catalog = await (await call("/connectors")).json<{ connectors: Frame[] }>();
    expect(catalog.connectors).toContainEqual(
      expect.objectContaining({ connectorId: CONNECTOR, connected: 1, limit: 1 }),
    );
  });

  it("改别名：校验形状与同 connector 内唯一；HL 不可改名", async () => {
    const first = await connect(account("rename-a"), [], "alpha");
    await connect(account("rename-b"), [], "beta");
    const renamed = await call(`/connections/${first}`, {
      method: "PATCH",
      body: { alias: "trading" },
    });
    expect(renamed.status).toBe(200);
    expect((await renamed.json<{ connection: Frame }>()).connection).toMatchObject({
      alias: "trading",
    });
    const clash = await call(`/connections/${first}`, { method: "PATCH", body: { alias: "beta" } });
    expect(clash.status).toBe(409);
    expect(await clash.json()).toEqual({ error: "ALIAS_TAKEN" });
    expect(
      (await call(`/connections/${first}`, { method: "PATCH", body: { alias: "Bad Name" } }))
        .status,
    ).toBe(400);
    const hl = await call("/connections/hl", { method: "PATCH", body: { alias: "x" } });
    expect(hl.status).toBe(409);
    expect(await hl.json()).toEqual({ error: "BUILTIN_CONNECTION" });
  });
});

describe("断开（ADR-0289 §7 / ADR-0295 §8）", () => {
  it("删密封凭据、撤所有 bot 的授予并移出已加载的 tool、请 Google 撤销；disconnected 行留着别名；再连同一账号按勾选重新授予", async () => {
    const reader = await createBot("Reader");
    const other = await createBot("Other");
    const email = account("disconnect");
    const connectionId = await connect(email, [reader, other], "desk");
    await loadTools(reader, [LIST_CALENDARS]);

    const response = await call(`/connections/${connectionId}`, { method: "DELETE" });
    expect(response.status).toBe(204);
    expect((await connections()).map((item) => item.connectorId)).toEqual(["hl"]);
    expect((await stats(email)).revokeCount).toBe(1);
    const state = await runInDurableObject(stub(), (_i, ctx) => {
      const db = createOwnerStores(ctx.storage);
      return {
        row: db.connections.get(connectionId),
        secret: db.connectionSecrets.get(connectionId),
        grants: db.connections.grants().filter((grant) => grant.connectionId === connectionId),
        loaded: db.loadedTools.list(reader),
        audit: ctx.storage.sql
          .exec<{ detail_json: string }>(
            "SELECT detail_json FROM bot_audit_events WHERE stage = 'connection_disconnected'",
          )
          .toArray()
          .map((row) => JSON.parse(row.detail_json) as Frame)
          .filter((detail) => detail["connectionId"] === connectionId),
      };
    });
    expect(state.row).toMatchObject({ status: "disconnected", alias: "desk" });
    expect(state.secret).toBeNull();
    expect(state.grants).toEqual([]);
    expect(state.loaded).not.toContain(LIST_CALENDARS);
    expect(state.audit).toEqual([
      {
        connectionId,
        connector: CONNECTOR,
        bots: 2,
        revoke: "revoked",
        client: "web",
        clearedParts: expect.any(Number),
      },
    ]);
    // 断开后 tool 不再暴露、调用回不可用；同一连接再断 → 404。
    expect((await runTool(reader, LIST_CALENDARS, {})).errorCode).toBe("connection_unavailable");
    expect((await call(`/connections/${connectionId}`, { method: "DELETE" })).status).toBe(404);

    // 再连同一账号：写回同一连接（别名保留），按这次勾选授予。
    const { draftId, authorizeUrl } = await authorize([other]);
    await callback(await consent(authorizeUrl, { account: email }));
    expect(await draft(draftId)).toMatchObject({
      status: "active",
      connectionId,
      reconnected: true,
      alias: "desk",
    });
    const back = (await connections()).find((item) => item.connectionId === connectionId);
    expect(back?.grants).toEqual(
      expect.arrayContaining([
        { botId: other, level: "read", writeMode: "ask" },
        { botId: reader, level: "off", writeMode: "ask" },
      ]),
    );
  });

  it("厂商撤销失败：断开照样生效，只记审计（revoke: failed）", async () => {
    const email = account("revoke-fails");
    const connectionId = await connect(email, []);
    await control("config", email, { revokeFails: "1" });
    expect((await call(`/connections/${connectionId}`, { method: "DELETE" })).status).toBe(204);
    expect((await connections()).map((item) => item.connectorId)).toEqual(["hl"]);
    const audit = await runInDurableObject(stub(), (_i, ctx) =>
      ctx.storage.sql
        .exec<{ detail_json: string }>(
          "SELECT detail_json FROM bot_audit_events WHERE stage = 'connection_disconnected'",
        )
        .toArray()
        .map((row) => JSON.parse(row.detail_json) as Frame)
        .filter((detail) => detail["connectionId"] === connectionId),
    );
    expect(audit).toEqual([expect.objectContaining({ connectionId, revoke: "failed" })]);
  });

  it("HL 连接不可断开（API 拒绝 409 BUILTIN_CONNECTION）", async () => {
    const response = await call("/connections/hl", { method: "DELETE" });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "BUILTIN_CONNECTION" });
    expect((await connections()).map((item) => item.connectorId)).toEqual(["hl"]);
  });
});

describe("needs_reauth：Reconnect 卡与重新授权（ADR-0289 §7 / ADR-0295 §9）", () => {
  it("失效后 tool 照常暴露、回 connection_unavailable + Reconnect 卡；Reconnect 写回同一连接，别名与授予不变", async () => {
    const bot = await createBot("Reconnect");
    const email = account("reauth");
    const connectionId = await connect(email, [bot], "desk");
    await control("revoke", email);
    const failed = await runTool(bot, LIST_CALENDARS, {});
    expect(failed.output).toMatchObject({
      error: "connection_unavailable",
      cards: [
        {
          kind: "connection.reconnect",
          connectionId,
          connectorId: CONNECTOR,
          title: "Google Calendar",
          alias: "desk",
        },
      ],
    });
    const again = await runTool(bot, LIST_CALENDARS, {});
    expect(again.output).toMatchObject({ cards: [expect.objectContaining({ connectionId })] });

    // 就地重新授权：只认原账号，回调即落。
    const { draftId, authorizeUrl } = await authorize([], "web", connectionId);
    await control("reset", email);
    const done = await callback(await consent(authorizeUrl, { account: email }));
    expect(completionCode(done.headers.get("location"))).toBeNull();
    expect(await draft(draftId)).toMatchObject({
      status: "active",
      connectionId,
      reconnected: true,
    });
    const after = (await connections()).find((item) => item.connectionId === connectionId);
    expect(after).toMatchObject({ status: "active", alias: "desk" });
    expect(after?.grants).toEqual(
      expect.arrayContaining([{ botId: bot, level: "read", writeMode: "ask" }]),
    );
    expect((await runTool(bot, LIST_CALENDARS, {})).errorCode).toBeNull();
  });

  it("重新授权时登录了另一个账号 → account_mismatch，token 被撤销，原连接不动", async () => {
    const email = account("owner");
    const connectionId = await connect(email, []);
    const stranger = account("stranger");
    const { draftId, authorizeUrl } = await authorize([], "mobile", connectionId);
    await callback(await consent(authorizeUrl, { account: stranger }));
    expect(await draft(draftId)).toMatchObject({ status: "failed", failure: "account_mismatch" });
    await eventually(async () => (await stats(stranger)).revokeCount === 1);
    expect((await connections()).filter((item) => item.connectorId === CONNECTOR)).toHaveLength(1);
    // 不在 / 别的 connector 的目标连接 → 404。
    const stray = await authorizeRaw({ bots: [], client: "web", connection: crypto.randomUUID() });
    expect(stray.status).toBe(404);
  });

  it("Routine 里撞上：tool 失败、Run 照常结束；推送 connection_needs_reauth 按连接 24 h 只推一次", async () => {
    await call("/credentials", {
      method: "POST",
      body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
    });
    const bot = await createBot("Morning");
    const email = account("routine");
    const connectionId = await connect(email, [bot], "desk");
    await loadTools(bot, [LIST_CALENDARS]);
    await control("revoke", email);

    const created = await call(`/bots/${bot}/routines`, {
      method: "POST",
      body: {
        name: "Calendar",
        task: `[tool:${LIST_CALENDARS}@{}]`,
        trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" },
      },
    });
    expect(created.status).toBe(201);
    const { routine } = await created.json<{ routine: { routineId: string } }>();
    for (const round of [1, 2]) {
      await fireRoutine(routine.routineId);
      const runs = await settledRoutineRuns(routine.routineId, round);
      expect(runs[0]).toMatchObject({ source: "routine", status: "succeeded" });
    }
    const outputs = await runInDurableObject(stub(), (_i, state) =>
      createOwnerStores(state.storage)
        .runs.listByRoutine(routine.routineId, 5)
        .flatMap((run) =>
          createOwnerStores(state.storage)
            .runs.listToolCalls(run.runId)
            .map((call) => call.errorCode),
        ),
    );
    expect(outputs).toEqual(["connection_unavailable", "connection_unavailable"]);
    const intents = await reauthIntents(connectionId);
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({
      thread: null,
      template: { key: "connection_needs_reauth", connectionId, connector: "Google Calendar" },
    });

    // 聊天里（非 Routine）撞上不推；去重点过了 24 h 才会再推。
    await runTool(bot, LIST_CALENDARS, {});
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connections SET reauth_notified_at = ? WHERE connection_id = ?",
        new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
        connectionId,
      );
    });
    await runTool(bot, LIST_CALENDARS, {}, "routine");
    await eventually(async () => (await reauthIntents(connectionId)).length === 2);
  });
});

/** 异步条件的轮询（`waitFor` 只收同步探针）。 */
async function eventually(probe: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (await probe()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("condition not met");
}

async function reauthIntents(connectionId: string) {
  // 本地 Queue 异步投递：多等几轮再取。
  await new Promise((resolve) => setTimeout(resolve, 200));
  const server = env.SERVER as unknown as {
    pushedIntents(): Promise<{ userId: string; thread: unknown; template: Frame }[]>;
  };
  return (await server.pushedIntents()).filter(
    (intent) =>
      intent.userId === GRACE.userId &&
      intent.template["key"] === "connection_needs_reauth" &&
      intent.template["connectionId"] === connectionId,
  );
}

/** 快进时钟：把这条 Routine 的 job 与 `next_fire_at` 拨到「刚到期」，跑一次 alarm（同 routine.integration）。 */
async function fireRoutine(routineId: string): Promise<void> {
  const due = new Date(Date.now() - 1000).toISOString();
  await runInDurableObject(stub(), (_i, state) => {
    const [job] = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        ROUTINE_FIRE_CALLBACK,
      )
      .toArray()
      .filter((row) => row.payload.includes(routineId));
    if (job === undefined) throw new Error("routine has no schedule");
    const payload = JSON.parse(job.payload) as { payload: Record<string, unknown> };
    payload.payload["fireAt"] = due;
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ?, payload = ? WHERE id = ?",
      Date.parse(due),
      JSON.stringify(payload),
      job.id,
    );
    state.storage.sql.exec(
      "UPDATE routine_routines SET next_fire_at = ? WHERE routine_id = ?",
      due,
      routineId,
    );
  });
  await runDurableObjectAlarm(stub());
}

async function settledRoutineRuns(routineId: string, count: number) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const runs = await runInDurableObject(stub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
    );
    if (runs.length >= count && runs.every((run) => run.status !== "running")) return runs;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}
