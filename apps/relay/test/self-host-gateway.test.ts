// 自建服务经官方网关（SIGO-83）的服务夹具：两个真实 Worker（Miniflare + 已提交迁移），一个当官方服务
//（持有假 Expo 与假 APNs 的外发），一个当自建服务（电脑挂在它的账号上）。手机用安装密钥在官方网关领凭据，
// 凭据随推送登记交给电脑；电脑（真实 Notifications）拿凭据把密封投递和实时活动上报交给官方网关。
// 断言：带有效凭据能送达；伪造、撤销、App 退出、超限的凭据被拒；官方网关的库里没有明文，也没有凭据原文。
import {
  createDecipheriv,
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  verify,
} from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createSocketServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  liveActivityFrontSchema,
  pushContentSchema,
  pushCredentialPath,
  pushInstallationPath,
  PUSH_PLACEHOLDER,
  type LiveActivityState,
  type PushContent,
  type PushRegistrationForGatewayInput,
} from "@sigo/notifications/contract";
import { PUSH_CREDENTIAL_RATE_LIMIT } from "@sigo/notifications/gateway";
import { Notifications, type InboxSource } from "@sigo/notifications/server";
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
const TOKEN = "ExpoPushToken[self-host-phone]";
const START_TOKEN = "c3".repeat(32);
/** 凭据路由每个 IP 每分钟的上限（apps/relay/src/push-gateway.ts）。 */
const PUSH_CREDENTIAL_IP_RATE_LIMIT = 600;
const apnsKey = generateKeyPairSync("ec", { namedCurve: "P-256" });

interface ExpoMessage {
  to: string;
  data: { registration: string; sealed: string };
  [field: string]: unknown;
}

interface ApnsCall {
  token: string;
  aps: {
    event: "start" | "update" | "end";
    "content-state": LiveActivityState;
    attributes?: { installation: string };
  };
}

/** 官方服务的外发：假 Expo（send 一律 ok）和假 APNs（核对 provider token 签名）。 */
function fakeProviders() {
  const sent: string[] = [];
  const receipts: string[][] = [];
  const tickets: string[] = [];
  const unregistered = new Set<string>();
  const state = { unavailable: false };
  const apns: ApnsCall[] = [];
  return {
    sent,
    receipts,
    tickets,
    unregistered,
    state,
    apns,
    messages: () => sent.map((body) => JSON.parse(body) as ExpoMessage),
    async outbound(request: Request) {
      const url = new URL(request.url);
      const body = await request.text();
      if (url.origin === "https://exp.host") {
        if (url.pathname.endsWith("/send")) {
          if (state.unavailable) return new Response(null, { status: 503 });
          sent.push(body);
          const id = randomUUID();
          tickets.push(id);
          return Response.json({ data: { status: "ok", id } });
        }
        const { ids } = JSON.parse(body) as { ids: string[] };
        receipts.push(ids);
        return Response.json({
          data: Object.fromEntries(
            ids.map((id) => [
              id,
              unregistered.has(id)
                ? { status: "error", details: { error: "DeviceNotRegistered" } }
                : { status: "ok" },
            ]),
          ),
        });
      }
      if (url.hostname === "api.sandbox.push.apple.com") {
        const [header = "", claims = "", signature = ""] = (
          request.headers.get("authorization") ?? ""
        )
          .replace(/^bearer /, "")
          .split(".");
        const valid = verify(
          "sha256",
          Buffer.from(`${header}.${claims}`),
          { key: apnsKey.publicKey, dsaEncoding: "ieee-p1363" },
          Buffer.from(signature, "base64url"),
        );
        if (!valid) return Response.json({ reason: "InvalidProviderToken" }, { status: 403 });
        const [, , , token = ""] = url.pathname.split("/");
        apns.push({ token, aps: (JSON.parse(body) as { aps: ApnsCall["aps"] }).aps });
        return new Response(null, { status: 200 });
      }
      return new Response(null, { status: 599 });
    },
  };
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

function openFront(key: Buffer, installation: string, sealed: string) {
  const packet = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, packet.subarray(0, 12));
  decipher.setAAD(Buffer.from(`Sigo live activity v1\n${installation}`));
  decipher.setAuthTag(packet.subarray(-16));
  return liveActivityFrontSchema.parse(
    JSON.parse(
      Buffer.concat([decipher.update(packet.subarray(12, -16)), decipher.final()]).toString(),
    ),
  );
}

function blocked(environmentId: string, turn = 1): InboxEntry {
  const reference = { environmentId, coreId: "core", address: "t1" };
  const since = Date.now() + 1000;
  const request: InboxRequest = { reference, createdAt: 1, turn, blockedAt: since };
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
    turn,
    parent: null,
    cwd: null,
    request,
    createdAt: 1,
    mark: { read: false, snoozedUntil: null, remindedAt: null, muted: false },
  };
}

function projection() {
  let inbox: TerminalInbox = { entries: [], fallback: null };
  const listeners = new Set<() => void>();
  const source: InboxSource = {
    current: () => ({
      inbox,
      resolve: (target): InboxResolution => ({
        status: "current",
        reference: "reference" in target ? target.reference : target,
      }),
    }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    set(entries: InboxEntry[]) {
      inbox = { entries, fallback: null };
      for (const listener of listeners) listener();
    },
  };
}

/** 官方服务（有 APNs key）和自建服务各起一个；电脑挂在自建服务的账号上。 */
async function fixture() {
  const official = fakeProviders();
  const port = await freePort();
  const officialService = await startService({
    origin: `http://127.0.0.1:${port}`,
    port,
    outbound: (request) => official.outbound(request),
    bindings: {
      APNS_KEY_ID: "TESTKEY123",
      APNS_TEAM_ID: "TEAM123456",
      APNS_PRIVATE_KEY: apnsKey.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    },
  });
  cleanup.push(() => officialService.dispose());

  // 自建服务的一切外发都记下来：经凭据的投递不该从这里出去。
  const selfHostedOutbound: string[] = [];
  const selfHostedPort = await freePort();
  const selfHosted = await startService({
    origin: `http://127.0.0.1:${selfHostedPort}`,
    port: selfHostedPort,
    outbound: (request) => {
      selfHostedOutbound.push(request.url);
      return new Response(null, { status: 599 });
    },
  });
  cleanup.push(() => selfHosted.dispose());
  const d1 = await selfHosted.d1();
  await seedSigningKey(d1);
  const account = await createTestAccount(d1, { name: "ada" });
  const environment = createEnvironment();
  expect((await link(selfHosted, account, environment)).status).toBe(200);
  return { official, officialService, selfHosted, selfHostedOutbound, environment };
}

/** 手机：一个安装号和安装密钥。 */
function phone() {
  return { installation: randomUUID(), secret: randomBytes(32).toString("base64url") };
}

function issue(
  service: TestService,
  { installation, secret }: { installation: string; secret: string },
  body: { registration: string; token?: string },
) {
  return service.fetch(pushInstallationPath(installation, "credentials"), {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ token: TOKEN, platform: "ios", ...body }),
  });
}

async function credentialFor(
  service: TestService,
  owner: { installation: string; secret: string },
  registration: string,
) {
  const response = await issue(service, owner, { registration });
  expect(response.status).toBe(200);
  const { credential } = (await response.json()) as { credential: string };
  return credential;
}

function withCredential(
  service: TestService,
  credential: string,
  method: string,
  path: string,
  body?: object,
) {
  return service.fetch(path, {
    method,
    headers: {
      Authorization: `Bearer ${credential}`,
      ...(body && { "Content-Type": "application/json" }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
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

/** 起一台挂在自建服务上的电脑：真实 Notifications，网关配置指向自建服务。 */
function runComputer(selfHosted: TestService, environment: TestEnvironment, source: InboxSource) {
  const directory = mkdtempSync(join(tmpdir(), "sigo-self-host-"));
  const notifications = new Notifications(directory, {
    gateway: {
      environmentId: environment.id,
      service: () => selfHosted.origin,
      sign: signWith(environment),
    },
  });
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

async function rows(service: TestService, table: string) {
  return (await (await service.d1()).prepare(`SELECT * FROM "${table}"`).all()).results;
}

test("自建服务的电脑拿凭据经官方网关送达，回执也经凭据查；官方库里没有明文和凭据原文", async () => {
  const { official, officialService, selfHosted, selfHostedOutbound, environment } =
    await fixture();
  const owner = phone();
  const registration = randomUUID();
  const credential = await credentialFor(officialService, owner, registration);
  const key = randomBytes(32);
  const { source, set } = projection();
  const { notifications } = runComputer(selfHosted, environment, source);
  const pushRegistration: PushRegistrationForGatewayInput = {
    registration,
    encryptionKey: key.toString("base64"),
    token: TOKEN,
    platform: "ios",
    gatewayCredential: { gateway: officialService.origin.origin, credential },
  };
  notifications.register("phone", pushRegistration);
  const entry = blocked(environment.id);
  set([entry]);

  await expect.poll(() => official.sent.length).toBe(1);
  const [message] = official.messages();
  if (!message) throw new Error("Missing message.");
  const { data, ...visible } = message;
  expect(visible).toMatchObject({
    to: TOKEN,
    title: PUSH_PLACEHOLDER.title,
    body: PUSH_PLACEHOLDER.body,
    categoryId: "sigo.request",
  });
  expect(data.registration).toBe(registration);
  expect(open(key, data)).toMatchObject({
    state: "blocked",
    title: SECRET_TITLE,
    message: SECRET_QUESTION,
    tail: SECRET_TAIL,
  });
  // 自建服务没有经手这条投递（它的网关会收到登记，但不发 Expo）。
  expect(selfHostedOutbound.filter((url) => url.startsWith("https://exp.host"))).toEqual([]);

  // 回执经凭据向官方网关查。
  const content = open(key, data);
  await expect
    .poll(
      () =>
        notifications.recordRead("phone", content.deliveryId, {
          status: "current",
          reference: entry.reference,
        }).state,
      { timeout: 10_000 },
    )
    .toBe("provider_accepted");
  expect(official.receipts).toHaveLength(1);

  // 官方网关只存哈希、token 和转发记录：整个库里找不到提醒内容，也找不到凭据和安装密钥原文。
  const [stored] = await rows(officialService, "push_credentials");
  expect(stored).toEqual({
    registration,
    installation: owner.installation,
    secret_hash: createHash("sha256").update(credential).digest("base64url"),
    token: TOKEN,
    platform: "ios",
    issued_at: expect.any(Number),
    window_start: expect.any(Number),
    window_count: expect.any(Number),
  });
  const d1 = await officialService.d1();
  const tables = await d1
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'",
    )
    .all<{ name: string }>();
  for (const { name } of tables.results) {
    const dump = JSON.stringify(await rows(officialService, name));
    for (const text of [
      SECRET_QUESTION,
      SECRET_TITLE,
      ...SECRET_TAIL,
      "secret-branch",
      credential,
      owner.secret,
      key.toString("base64"),
    ])
      expect(`${name}: ${dump}`).not.toContain(text);
  }
});

test("伪造、已撤销、App 退出后和超过限流的凭据都被拒绝", async () => {
  const { official, officialService, selfHosted, environment } = await fixture();
  const owner = phone();
  const send = (credential: string) =>
    withCredential(officialService, credential, "POST", pushCredentialPath("send"), {
      id: randomUUID(),
      message: sealedMessage(),
    });

  // 伪造：形状对但网关没签发过；形状不对；没有凭据。
  expect((await send(randomBytes(32).toString("base64url"))).status).toBe(401);
  expect((await send("not-a-credential")).status).toBe(401);
  const anonymous = await officialService.fetch(pushCredentialPath("send"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: randomUUID(), message: sealedMessage() }),
  });
  expect(anonymous.status).toBe(401);
  expect(await anonymous.json()).toEqual({ error: "invalid_credential" });

  // 安装密钥不对领不到凭据；别的安装抢不走已签发的登记号。
  const registration = randomUUID();
  const credential = await credentialFor(officialService, owner, registration);
  expect(
    (
      await issue(
        officialService,
        { ...owner, secret: randomBytes(32).toString("base64url") },
        {
          registration: randomUUID(),
        },
      )
    ).status,
  ).toBe(401);
  expect((await issue(officialService, phone(), { registration })).status).toBe(409);
  // 有效凭据能发；只接受占位文案，明文标题不转发。
  expect((await send(credential)).status).toBe(200);
  const plaintext = await withCredential(
    officialService,
    credential,
    "POST",
    pushCredentialPath("send"),
    {
      id: randomUUID(),
      message: { ...sealedMessage(), title: SECRET_TITLE },
    },
  );
  expect(plaintext.status).toBe(400);
  // 同一登记再领一次：旧凭据随即失效。
  const rotated = await credentialFor(officialService, owner, registration);
  expect((await send(credential)).status).toBe(401);
  expect((await send(rotated)).status).toBe(200);
  expect(official.sent).toHaveLength(2);

  // 电脑撤销设备：Companion 到官方网关作废这份凭据（按撤销后的推送循环时序断言）。
  const { source } = projection();
  const { notifications, trusted } = runComputer(selfHosted, environment, source);
  notifications.register("phone", {
    registration,
    encryptionKey: randomBytes(32).toString("base64"),
    token: TOKEN,
    platform: "ios",
    gatewayCredential: { gateway: officialService.origin.origin, credential: rotated },
  });
  trusted.delete("phone");
  notifications.revoke("phone");
  await expect.poll(async () => (await rows(officialService, "push_credentials")).length).toBe(0);
  const revoked = await send(rotated);
  expect(revoked.status).toBe(401);
  expect(await revoked.json()).toEqual({ error: "invalid_credential" });

  // App 退出：删除整个安装，它的所有凭据失效。
  const laptop = await credentialFor(officialService, owner, randomUUID());
  const desktop = await credentialFor(officialService, owner, randomUUID());
  expect(
    (
      await officialService.fetch(pushInstallationPath(owner.installation), {
        method: "DELETE",
        headers: { Authorization: `Bearer ${owner.secret}` },
      })
    ).status,
  ).toBe(200);
  expect((await send(laptop)).status).toBe(401);
  expect((await send(desktop)).status).toBe(401);
  expect(await rows(officialService, "push_installations")).not.toContainEqual(
    expect.objectContaining({ installation: owner.installation }),
  );

  // 限流按凭据计：本窗口用满后拒绝，另一份凭据不受影响。
  const busy = phone();
  const limited = await credentialFor(officialService, busy, randomUUID());
  const other = await credentialFor(officialService, busy, randomUUID());
  const receipts = (credential: string) =>
    withCredential(officialService, credential, "POST", pushCredentialPath("receipts"), {
      ids: ["ticket"],
    });
  for (let index = 0; index < PUSH_CREDENTIAL_RATE_LIMIT.max; index += 1)
    expect((await receipts(limited)).status).toBe(200);
  const over = await receipts(limited);
  expect(over.status).toBe(429);
  expect(await over.json()).toEqual({ error: "rate_limited" });
  expect((await send(limited)).status).toBe(429);
  expect((await receipts(other)).status).toBe(200);
});

test("自建服务的电脑经凭据上报实时活动：官方网关按安装启动，只发计数和这台手机的密文", async () => {
  const { official, officialService, selfHosted, environment } = await fixture();
  const owner = phone();
  const registration = randomUUID();
  const displayKey = randomBytes(32);
  // 手机：用安装密钥登记 push-to-start token（不要官方账号），再为这台电脑领凭据。
  expect(
    (
      await officialService.fetch(pushInstallationPath(owner.installation, "live-activity"), {
        method: "PUT",
        headers: { Authorization: `Bearer ${owner.secret}`, "Content-Type": "application/json" },
        body: JSON.stringify({ apnsEnvironment: "sandbox", startToken: START_TOKEN }),
      })
    ).status,
  ).toBe(200);
  const credential = await credentialFor(officialService, owner, registration);
  const { source, set } = projection();
  const { notifications } = runComputer(selfHosted, environment, source);
  notifications.register("phone", {
    registration,
    encryptionKey: randomBytes(32).toString("base64"),
    token: TOKEN,
    platform: "ios",
    liveActivity: { installation: owner.installation, displayKey: displayKey.toString("base64") },
    gatewayCredential: { gateway: officialService.origin.origin, credential },
  });
  set([blocked(environment.id)]);

  await expect.poll(() => official.apns.length).toBe(1);
  const [start] = official.apns;
  expect(start).toMatchObject({
    token: START_TOKEN,
    aps: {
      event: "start",
      attributes: { installation: owner.installation },
      "content-state": { computers: 1, waiting: 1, working: 0, doneToday: 0 },
    },
  });
  const front = start?.aps["content-state"].front;
  if (!front) throw new Error("Missing sealed front.");
  expect(openFront(displayKey, owner.installation, front)).toEqual({
    title: SECRET_TITLE,
    message: SECRET_QUESTION,
  });
  const dump = JSON.stringify([
    await rows(officialService, "push_credential_reports"),
    await rows(officialService, "live_activity_installations"),
  ]);
  for (const text of [SECRET_QUESTION, SECRET_TITLE]) expect(dump).not.toContain(text);
  expect(await rows(officialService, "live_activity_installations")).toEqual([
    expect.objectContaining({ installation: owner.installation, account_id: null }),
  ]);

  // App 退出：实时活动安装和上报随推送安装一起删掉。
  await officialService.fetch(pushInstallationPath(owner.installation), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${owner.secret}` },
  });
  expect(await rows(officialService, "live_activity_installations")).toEqual([]);
  expect(await rows(officialService, "push_credential_reports")).toEqual([]);
});

test("凭据回执报 DeviceNotRegistered 时作废发它时的凭据；换了 token 的新凭据不受旧回执影响", async () => {
  const { official, officialService } = await fixture();
  const owner = phone();
  const registration = randomUUID();
  const sendPath = pushCredentialPath("send");
  const receiptsPath = pushCredentialPath("receipts");
  const send = (credential: string) =>
    withCredential(officialService, credential, "POST", sendPath, {
      id: randomUUID(),
      message: sealedMessage(),
    });

  // 旧 token 发出一条，手机换了 token 重新领凭据，随后旧 ticket 的回执才报 token 失效。
  const old = await credentialFor(officialService, owner, registration);
  expect((await send(old)).status).toBe(200);
  const stale = official.tickets.at(-1)!;
  const renewedResponse = await issue(officialService, owner, {
    registration,
    token: "ExpoPushToken[renewed]",
  });
  const { credential: renewed } = (await renewedResponse.json()) as { credential: string };
  official.unregistered.add(stale);
  const staleReceipt = await withCredential(officialService, renewed, "POST", receiptsPath, {
    ids: [stale],
  });
  expect(staleReceipt.status).toBe(200);
  expect((await send(renewed)).status).toBe(200);

  // 当前 token 的回执报失效：凭据作废，之后经它的调用被拒，手机下次打开 App 重新领。
  const current = official.tickets.at(-1)!;
  official.unregistered.add(current);
  expect(
    (await withCredential(officialService, renewed, "POST", receiptsPath, { ids: [current] }))
      .status,
  ).toBe(200);
  expect(await rows(officialService, "push_credentials")).toEqual([]);
  expect((await send(renewed)).status).toBe(401);
});

test("经凭据转发时 Expo 失败不占住转发 id：同一 id 可以重试", async () => {
  const { official, officialService } = await fixture();
  const credential = await credentialFor(officialService, phone(), randomUUID());
  const body = { id: randomUUID(), message: sealedMessage() };
  const send = () =>
    withCredential(officialService, credential, "POST", pushCredentialPath("send"), body);
  official.state.unavailable = true;
  const failed = await send();
  expect(failed.status).toBe(502);
  expect(await rows(officialService, "push_credential_forwards")).toEqual([]);
  official.state.unavailable = false;
  expect((await send()).status).toBe(200);
  expect((await send()).status).toBe(409);
});

test("凭据路由在查凭据之前按 IP 限流：同一 IP 超过上限被拒，其他 IP 不受影响", async () => {
  const { officialService } = await fixture();
  const attempt = (ip: string) =>
    officialService.fetch(pushCredentialPath("send"), {
      ip,
      method: "POST",
      headers: {
        Authorization: `Bearer ${randomBytes(32).toString("base64url")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id: randomUUID(), message: sealedMessage() }),
    });
  const statuses = new Set<number>();
  for (let index = 0; index < PUSH_CREDENTIAL_IP_RATE_LIMIT; index += 1)
    statuses.add((await attempt("203.0.113.9")).status);
  expect([...statuses]).toEqual([401]);
  const limited = await attempt("203.0.113.9");
  expect(limited.status).toBe(429);
  expect(await limited.json()).toEqual({ error: "rate_limited" });
  expect((await attempt("203.0.113.10")).status).toBe(401);
});
