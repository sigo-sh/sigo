// 推送网关的本地服务夹具：真实 Worker（Miniflare + 已提交迁移）里的网关把 Companion 的密封投递
// 转给假 Expo；同一份投影另起一个直连 Expo 的 Notifications，两条路到达假 Expo 的内容逐项对比。
import { createDecipheriv, randomBytes, randomUUID, sign } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as createSocketServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  pushContentSchema,
  pushGatewayPath,
  PUSH_PLACEHOLDER,
  type PushContent,
} from "@sigo/notifications/contract";
import { Notifications, type InboxSource } from "@sigo/notifications/server";
import { ENVIRONMENT_REQUEST_SCHEME, environmentRequestMessage } from "@sigo/relay/contract";
import type {
  InboxEntry,
  InboxRequest,
  InboxResolution,
  TerminalInbox,
} from "@sigo/terminals/contract";
import { afterEach, expect, test } from "vitest";

import { createTestAccount, seedSigningKey } from "./accounts.ts";
import { createEnvironment, link, type TestEnvironment } from "./environments.ts";
import { startService, type TestService } from "./service.ts";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).toReversed()) await step();
});

const SECRET_QUESTION = "要把 secret-branch 强推到 origin 吗？";
const SECRET_TITLE = "private-agent";
const SECRET_TAIL = ["$ git push --force", "remote: private-repo"];
const TOKEN = "ExpoPushToken[gateway-phone]";

interface ExpoMessage {
  to: string;
  data: { registration: string; sealed: string };
  [field: string]: unknown;
}

/**
 * 假 Expo Push：记录 send 的原文，回执默认 ok。既能作 Worker 的外发替身，也能作直连的 HTTP 服务。
 * `unavailable` 为 true 时 send 回 503；`unregistered` 里的 ticket 回执报 DeviceNotRegistered。
 */
function fakeExpo() {
  const sent: string[] = [];
  const receipts: string[][] = [];
  const tickets: string[] = [];
  const unregistered = new Set<string>();
  const state = { unavailable: false };
  async function handle(path: string, body: string) {
    if (path.endsWith("/send")) {
      sent.push(body);
      const id = randomUUID();
      tickets.push(id);
      return { data: { status: "ok", id } };
    }
    const { ids } = JSON.parse(body) as { ids: string[] };
    receipts.push(ids);
    return {
      data: Object.fromEntries(
        ids.map((id) => [
          id,
          unregistered.has(id)
            ? { status: "error", details: { error: "DeviceNotRegistered" } }
            : { status: "ok" },
        ]),
      ),
    };
  }
  return {
    sent,
    receipts,
    tickets,
    unregistered,
    state,
    messages: () => sent.map((body) => JSON.parse(body) as ExpoMessage),
    async outbound(request: Request) {
      const url = new URL(request.url);
      if (url.origin !== "https://exp.host") return new Response(null, { status: 599 });
      if (state.unavailable && url.pathname.endsWith("/send")) {
        await request.body?.cancel();
        return new Response(null, { status: 503 });
      }
      return Response.json(await handle(url.pathname, await request.text()));
    },
    async listen() {
      const server: Server = createServer(async (incoming, outgoing) => {
        let body = "";
        for await (const chunk of incoming.setEncoding("utf8")) body += chunk;
        outgoing.setHeader("Content-Type", "application/json");
        outgoing.end(JSON.stringify(await handle(incoming.url ?? "", body)));
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      cleanup.push(() => {
        server.closeAllConnections();
        server.close();
      });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing address.");
      return `http://127.0.0.1:${address.port}`;
    },
  };
}

function only<T>(items: T[]): T {
  const [item] = items;
  if (items.length !== 1 || item === undefined)
    throw new Error(`Expected one, got ${items.length}.`);
  return item;
}

async function freePort() {
  const server = createSocketServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  if (!address || typeof address === "string") throw new Error("Missing port.");
  return address.port;
}

function signWith(environment: TestEnvironment) {
  return async (message: string) =>
    sign("sha256", Buffer.from(message), {
      key: environment.signingKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
}

function open(key: Buffer, { registration, sealed }: ExpoMessage["data"]): PushContent {
  const packet = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, packet.subarray(0, 12));
  decipher.setAAD(Buffer.from(`Sigo push v1\n${registration}`));
  decipher.setAuthTag(packet.subarray(-16));
  return pushContentSchema.parse(
    JSON.parse(
      Buffer.concat([decipher.update(packet.subarray(12, -16)), decipher.final()]).toString(),
    ),
  );
}

function blocked(environmentId: string): InboxEntry {
  const reference = { environmentId, coreId: "core", address: "t1" };
  const since = Date.now() + 1000;
  const request: InboxRequest = { reference, createdAt: 1, turn: 1, blockedAt: since };
  return {
    reference,
    group: "attention",
    state: "blocked",
    title: SECRET_TITLE,
    agent: null,
    kind: "question",
    message: SECRET_QUESTION,
    progress: null,
    since,
    turn: 1,
    parent: null,
    cwd: null,
    request,
    createdAt: 1,
    mark: { read: false, snoozedUntil: null, remindedAt: null, muted: false },
  };
}

/** 可控投影：两个 Notifications 读同一份，改条目后同时唤醒。 */
function projection() {
  let inbox: TerminalInbox = { entries: [], fallback: null };
  let resolve = (request: InboxRequest): InboxResolution => ({
    status: "current",
    reference: request.reference,
  });
  const listeners = new Set<() => void>();
  const source: InboxSource = {
    current: () => ({ inbox, resolve: (target) => resolve(target as InboxRequest) }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    set(entries: InboxEntry[], resolver?: typeof resolve) {
      inbox = { entries, fallback: null };
      if (resolver) resolve = resolver;
      for (const listener of listeners) listener();
    },
  };
}

interface Started {
  notifications: Notifications;
  trusted: Set<string>;
}

function run(notifications: Notifications, source: InboxSource, directory: string): Started {
  const trusted = new Set(["phone"]);
  const shutdown = new AbortController();
  const running = notifications.run(
    source,
    () => [...trusted],
    { viewing: () => false, away: () => true, tail: async () => SECRET_TAIL },
    shutdown.signal,
  );
  cleanup.push(async () => {
    shutdown.abort();
    await running;
    notifications.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { notifications, trusted };
}

async function gatewayFixture() {
  const viaGateway = fakeExpo();
  const port = await freePort();
  const service = await startService({
    origin: `http://127.0.0.1:${port}`,
    port,
    outbound: (request) => viaGateway.outbound(request),
  });
  cleanup.push(() => service.dispose());
  const d1 = await service.d1();
  await seedSigningKey(d1);
  const account = await createTestAccount(d1, { name: "ada" });
  const environment = createEnvironment();
  expect((await link(service, account, environment)).status).toBe(200);
  return { service, d1, environment, viaGateway };
}

function register(notifications: Notifications, key: Buffer, registration: string) {
  notifications.register("phone", {
    registration,
    encryptionKey: key.toString("base64"),
    token: TOKEN,
    platform: "ios",
  });
}

async function gatewayRows(service: TestService) {
  const d1 = await service.d1();
  const registrations = await d1.prepare("SELECT * FROM push_registrations").all();
  const forwards = await d1.prepare("SELECT * FROM push_forwards").all();
  return { registrations: registrations.results, forwards: forwards.results };
}

function sealedMessage() {
  return {
    ttl: 60,
    priority: "high",
    data: { registration: randomUUID(), sealed: randomBytes(64).toString("base64") },
    title: PUSH_PLACEHOLDER.title,
    body: PUSH_PLACEHOLDER.body,
  };
}

/** 环境签名的网关请求（Companion 之外直接打网关，验证网关自己的拒绝）。 */
async function signedRequest(
  service: TestService,
  environment: TestEnvironment,
  method: string,
  path: string,
  body: object,
) {
  const text = JSON.stringify(body);
  const timestamp = Date.now();
  const { createHash } = await import("node:crypto");
  const signature = await signWith(environment)(
    environmentRequestMessage({
      method,
      path,
      timestamp,
      bodyDigest: createHash("sha256").update(text).digest("base64url"),
    }),
  );
  return service.fetch(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `${ENVIRONMENT_REQUEST_SCHEME} ${timestamp}.${signature}`,
    },
    body: text,
  });
}

test("经网关到达假 Expo 的投递与直连时一致，撤回也一样；回执经网关查", async () => {
  const { service, environment, viaGateway } = await gatewayFixture();
  const direct = fakeExpo();
  const directOrigin = await direct.listen();
  const { source, set } = projection();
  const key = randomBytes(32);
  const registration = randomUUID();

  const gatewayDirectory = mkdtempSync(join(tmpdir(), "sigo-gateway-"));
  const gateway = new Notifications(gatewayDirectory, {
    gateway: {
      environmentId: environment.id,
      service: () => service.origin,
      sign: signWith(environment),
    },
  });
  register(gateway, key, registration);
  const directDirectory = mkdtempSync(join(tmpdir(), "sigo-direct-"));
  const plain = new Notifications(directDirectory, { expoOrigin: directOrigin });
  register(plain, key, registration);
  const started = run(gateway, source, gatewayDirectory);
  run(plain, source, directDirectory);

  // 先等网关登记同步完成，再出现等你处理，确保这一条确实经网关发出。
  await expect.poll(async () => (await gatewayRows(service)).registrations.length).toBe(1);
  const entry = blocked(environment.id);
  set([entry]);
  await expect.poll(() => viaGateway.sent.length).toBe(1);
  await expect.poll(() => direct.sent.length).toBe(1);

  const fromGateway = only(viaGateway.messages());
  const fromDirect = only(direct.messages());
  const { data: gatewayData, ...gatewayVisible } = fromGateway;
  const { data: directData, ...directVisible } = fromDirect;
  expect(gatewayVisible).toEqual(directVisible);
  expect(gatewayVisible).toMatchObject({
    to: TOKEN,
    title: PUSH_PLACEHOLDER.title,
    body: PUSH_PLACEHOLDER.body,
    categoryId: "sigo.request",
    collapseId: expect.any(String),
  });
  expect(gatewayData.registration).toBe(directData.registration);
  const gatewayContent = open(key, gatewayData);
  const directContent = open(key, directData);
  expect({ ...gatewayContent, deliveryId: null }).toEqual({ ...directContent, deliveryId: null });
  expect(gatewayContent).toMatchObject({
    state: "blocked",
    title: SECRET_TITLE,
    message: SECRET_QUESTION,
    tail: SECRET_TAIL,
    collapse: gatewayVisible.collapseId,
  });

  // 回执：经网关的投递向网关查，网关只转发本环境的 ticket。
  await expect
    .poll(
      () =>
        started.notifications.recordRead("phone", gatewayContent.deliveryId, {
          status: "current",
          reference: entry.reference,
        }).state,
      { timeout: 10_000 },
    )
    .toBe("provider_accepted");
  expect(viaGateway.receipts).toHaveLength(1);

  // 请求在别处处理：两条路都用同一替换键发「已在别处处理」。上面那次 recordRead 读过网关这条，
  // 只有直连的会撤回；重新发一条新请求再比较撤回。
  const next = { ...blocked(environment.id), turn: 2 };
  next.request = { ...next.request!, turn: 2 };
  set([next]);
  await expect.poll(() => viaGateway.sent.length).toBe(2);
  await expect.poll(() => direct.sent.length).toBeGreaterThanOrEqual(2);
  set([], () => ({ status: "handled" }));
  await expect.poll(() => viaGateway.sent.length).toBe(3);
  const withdrawn = viaGateway.messages().at(2);
  if (!withdrawn) throw new Error("Missing withdrawal.");
  const directWithdrawn = direct
    .messages()
    .find(
      (message) =>
        message.collapseId === withdrawn.collapseId && open(key, message.data).state === "handled",
    );
  expect(directWithdrawn).toBeDefined();
  const { data: withdrawnData, ...withdrawnVisible } = withdrawn;
  const { data: directWithdrawnData, ...directWithdrawnVisible } = directWithdrawn!;
  expect(withdrawnVisible).toEqual(directWithdrawnVisible);
  expect({ ...open(key, withdrawnData), deliveryId: null }).toEqual({
    ...open(key, directWithdrawnData),
    deliveryId: null,
  });
  expect(open(key, withdrawnData).state).toBe("handled");
});

test("网关存储只有 token 和转发记录，没有标题、问题和终端内容", async () => {
  const { service, environment, viaGateway } = await gatewayFixture();
  const { source, set } = projection();
  const directory = mkdtempSync(join(tmpdir(), "sigo-gateway-"));
  const notifications = new Notifications(directory, {
    gateway: {
      environmentId: environment.id,
      service: () => service.origin,
      sign: signWith(environment),
    },
  });
  register(notifications, randomBytes(32), randomUUID());
  run(notifications, source, directory);
  await expect.poll(async () => (await gatewayRows(service)).registrations.length).toBe(1);
  set([blocked(environment.id)]);
  await expect.poll(() => viaGateway.sent.length).toBe(1);
  await expect.poll(async () => (await gatewayRows(service)).forwards[0]?.ticket).toBeTruthy();

  const { registrations, forwards } = await gatewayRows(service);
  expect(registrations).toEqual([
    {
      environment_id: environment.id,
      device: "phone",
      token: TOKEN,
      platform: "ios",
      registered_at: expect.any(Number),
    },
  ]);
  expect(forwards).toEqual([
    {
      environment_id: environment.id,
      id: expect.any(String),
      device: "phone",
      token: TOKEN,
      ticket: expect.any(String),
      forwarded_at: expect.any(Number),
    },
  ]);
  // 整个库（含所有表）里都找不到提醒内容。
  const d1 = await service.d1();
  const tables = await d1
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'",
    )
    .all<{ name: string }>();
  for (const { name } of tables.results) {
    const dump = JSON.stringify((await d1.prepare(`SELECT * FROM "${name}"`).all()).results);
    for (const text of [SECRET_QUESTION, SECRET_TITLE, ...SECRET_TAIL, "secret-branch"])
      expect(`${name}: ${dump}`).not.toContain(text);
  }
});

test("设备撤销后网关删掉它的 token，不再为它转发；网关拒绝伪造签名、明文消息和重放", async () => {
  const { service, environment, viaGateway } = await gatewayFixture();
  const { source, set } = projection();
  const directory = mkdtempSync(join(tmpdir(), "sigo-gateway-"));
  const notifications = new Notifications(directory, {
    gateway: {
      environmentId: environment.id,
      service: () => service.origin,
      sign: signWith(environment),
    },
  });
  register(notifications, randomBytes(32), randomUUID());
  const { trusted } = run(notifications, source, directory);
  await expect.poll(async () => (await gatewayRows(service)).registrations.length).toBe(1);

  const sendPath = pushGatewayPath(environment.id, "send");
  const sealed = {
    ttl: 60,
    priority: "high",
    data: { registration: randomUUID(), sealed: randomBytes(64).toString("base64") },
    title: PUSH_PLACEHOLDER.title,
    body: PUSH_PLACEHOLDER.body,
  };
  // 明文标题不是占位文案：网关不转发。
  expect(
    (
      await signedRequest(service, environment, "POST", sendPath, {
        id: randomUUID(),
        device: "phone",
        message: { ...sealed, title: SECRET_TITLE },
      })
    ).status,
  ).toBe(400);
  // 别的环境的钥签的：拒绝。
  const forged = await signedRequest(service, createEnvironment(), "POST", sendPath, {
    id: randomUUID(),
    device: "phone",
    message: sealed,
  });
  expect(forged.status).toBe(401);
  // 同一转发 id 只转发一次。
  const id = randomUUID();
  const first = await signedRequest(service, environment, "POST", sendPath, {
    id,
    device: "phone",
    message: sealed,
  });
  expect(first.status).toBe(200);
  const replay = await signedRequest(service, environment, "POST", sendPath, {
    id,
    device: "phone",
    message: sealed,
  });
  expect(replay.status).toBe(409);
  expect(viaGateway.sent).toHaveLength(1);

  // Access 撤销设备：推送登记随撤销删除（级联），再唤醒推送循环。
  trusted.delete("phone");
  notifications.revoke("phone");
  await expect.poll(async () => (await gatewayRows(service)).registrations.length).toBe(0);
  const afterRevoke = await signedRequest(service, environment, "POST", sendPath, {
    id: randomUUID(),
    device: "phone",
    message: sealed,
  });
  expect(afterRevoke.status).toBe(404);
  expect(await afterRevoke.json()).toEqual({ error: "device_not_registered" });
  set([blocked(environment.id)]);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(viaGateway.sent).toHaveLength(1);
});

test("环境解除后网关随 EnvironmentLink 删掉它的登记和转发记录", async () => {
  const { service, d1, environment } = await gatewayFixture();
  const path = pushGatewayPath(environment.id, "registrations", "phone");
  expect(
    (await signedRequest(service, environment, "PUT", path, { token: TOKEN, platform: "ios" }))
      .status,
  ).toBe(200);
  expect((await gatewayRows(service)).registrations).toHaveLength(1);
  await d1
    .prepare("DELETE FROM environment_links WHERE environment_id = ?")
    .bind(environment.id)
    .run();
  expect((await gatewayRows(service)).registrations).toHaveLength(0);
  expect(
    (await signedRequest(service, environment, "PUT", path, { token: TOKEN, platform: "ios" }))
      .status,
  ).toBe(401);
});

test("服务没有网关（切换期的旧版服务）时改为直连 Expo", async () => {
  const direct = fakeExpo();
  const directOrigin = await direct.listen();
  // 旧版服务：任何网关路径都是没有 JSON 体的 404。
  const old = createServer((_incoming, outgoing) => outgoing.writeHead(404).end());
  old.listen(0, "127.0.0.1");
  await once(old, "listening");
  cleanup.push(() => {
    old.closeAllConnections();
    old.close();
  });
  const address = old.address();
  if (!address || typeof address === "string") throw new Error("Missing address.");
  const environment = createEnvironment();
  const { source, set } = projection();
  const directory = mkdtempSync(join(tmpdir(), "sigo-gateway-"));
  const notifications = new Notifications(directory, {
    expoOrigin: directOrigin,
    gateway: {
      environmentId: environment.id,
      service: () => new URL(`http://127.0.0.1:${address.port}`),
      sign: signWith(environment),
    },
  });
  register(notifications, randomBytes(32), randomUUID());
  run(notifications, source, directory);
  set([blocked(environment.id)]);
  await expect.poll(() => direct.sent.length).toBe(1);
  expect(direct.messages()[0]).toMatchObject({ to: TOKEN });
});

test("旧 ticket 的回执报 DeviceNotRegistered 时，只删发它时的 token，不删环境新登记的 token", async () => {
  const { service, environment, viaGateway } = await gatewayFixture();
  const registrationPath = pushGatewayPath(environment.id, "registrations", "phone");
  const put = (token: string) =>
    signedRequest(service, environment, "PUT", registrationPath, { token, platform: "ios" });
  expect((await put("ExpoPushToken[old]")).status).toBe(200);
  const sent = await signedRequest(
    service,
    environment,
    "POST",
    pushGatewayPath(environment.id, "send"),
    {
      id: randomUUID(),
      device: "phone",
      message: sealedMessage(),
    },
  );
  expect(sent.status).toBe(200);
  const ticket = only(viaGateway.tickets);
  // 手机换了 token，环境重新登记；随后旧 ticket 的回执才报 token 失效。
  expect((await put("ExpoPushToken[new]")).status).toBe(200);
  viaGateway.unregistered.add(ticket);
  const receipts = await signedRequest(
    service,
    environment,
    "POST",
    pushGatewayPath(environment.id, "receipts"),
    { ids: [ticket] },
  );
  expect(await receipts.json()).toEqual({
    data: { [ticket]: { status: "error", details: { error: "DeviceNotRegistered" } } },
  });
  expect((await gatewayRows(service)).registrations).toEqual([
    expect.objectContaining({ device: "phone", token: "ExpoPushToken[new]" }),
  ]);

  // 回执对应的还是当前 token 时照常删掉。
  expect(
    (
      await signedRequest(service, environment, "POST", pushGatewayPath(environment.id, "send"), {
        id: randomUUID(),
        device: "phone",
        message: sealedMessage(),
      })
    ).status,
  ).toBe(200);
  const current = viaGateway.tickets.at(-1)!;
  viaGateway.unregistered.add(current);
  await signedRequest(service, environment, "POST", pushGatewayPath(environment.id, "receipts"), {
    ids: [current],
  });
  expect((await gatewayRows(service)).registrations).toEqual([]);
});

test("Expo 调用失败时不占住转发 id：同一 id 可以重试", async () => {
  const { service, environment, viaGateway } = await gatewayFixture();
  expect(
    (
      await signedRequest(
        service,
        environment,
        "PUT",
        pushGatewayPath(environment.id, "registrations", "phone"),
        { token: TOKEN, platform: "ios" },
      )
    ).status,
  ).toBe(200);
  const send = { id: randomUUID(), device: "phone", message: sealedMessage() };
  const sendPath = pushGatewayPath(environment.id, "send");
  viaGateway.state.unavailable = true;
  const failed = await signedRequest(service, environment, "POST", sendPath, send);
  expect(failed.status).toBe(502);
  expect(await failed.json()).toEqual({ error: "provider_unavailable" });
  expect((await gatewayRows(service)).forwards).toEqual([]);
  viaGateway.state.unavailable = false;
  expect((await signedRequest(service, environment, "POST", sendPath, send)).status).toBe(200);
  expect((await signedRequest(service, environment, "POST", sendPath, send)).status).toBe(409);
});

test("push gateway accepts both English and legacy Chinese placeholder bodies and rejects arbitrary text", async () => {
  const { service, environment, viaGateway } = await gatewayFixture();
  expect(
    (
      await signedRequest(
        service,
        environment,
        "PUT",
        pushGatewayPath(environment.id, "registrations", "phone"),
        { token: TOKEN, platform: "ios" },
      )
    ).status,
  ).toBe(200);

  const sendPath = pushGatewayPath(environment.id, "send");
  const english = await signedRequest(service, environment, "POST", sendPath, {
    id: randomUUID(),
    device: "phone",
    message: { ...sealedMessage(), body: "New notification. Open Sigo to view." },
  });
  expect(english.status).toBe(200);

  const legacyChinese = await signedRequest(service, environment, "POST", sendPath, {
    id: randomUUID(),
    device: "phone",
    message: { ...sealedMessage(), body: "有新提醒，打开应用查看。" },
  });
  expect(legacyChinese.status).toBe(200);

  const arbitrary = await signedRequest(service, environment, "POST", sendPath, {
    id: randomUUID(),
    device: "phone",
    message: { ...sealedMessage(), body: "Secret terminal output" },
  });
  expect(arbitrary.status).toBe(400);
  expect(await arbitrary.json()).toEqual({ error: "invalid_request" });

  expect(viaGateway.messages().map((message) => message.body)).toEqual([
    "New notification. Open Sigo to view.",
    "有新提醒，打开应用查看。",
  ]);
});
