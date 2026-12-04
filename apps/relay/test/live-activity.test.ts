// 锁屏实时活动的本地服务夹具：真实 Worker（Miniflare + 已提交迁移）里的网关汇总两台电脑的上报，
// 直连假 APNs。一台电脑是真实的 Notifications（密封最前一条），另一台直接发环境签名的上报。
// 断言：APNs 与网关只看得到计数和密文；启动、更新（priority 10 / 5）、归零 30 分钟结束、到期后由新请求重开；
// sandbox / production 走各自的主机。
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
  liveActivityInstallationPath,
  pushGatewayPath,
  type LiveActivityState,
} from "@sigo/notifications/contract";
import {
  LIVE_ACTIVITY_IDLE_END_MS,
  LIVE_ACTIVITY_REPORT_TTL_MS,
} from "@sigo/notifications/gateway";
import { Notifications, type InboxSource } from "@sigo/notifications/server";
import { ENVIRONMENT_REQUEST_SCHEME, environmentRequestMessage } from "@sigo/relay/contract";
import type {
  InboxEntry,
  InboxRequest,
  InboxResolution,
  TerminalInbox,
} from "@sigo/terminals/contract";
import { afterEach, expect, test } from "vitest";

import { createTestAccount, seedSigningKey, type TestAccount } from "./accounts.ts";
import { createEnvironment, link, type TestEnvironment } from "./environments.ts";
import { startService, type TestService } from "./service.ts";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).toReversed()) await step();
});

const SECRET_QUESTION = "要把 secret-branch 强推到 origin 吗？";
const SECRET_TITLE = "private-agent";
const START_TOKEN = "a1".repeat(32);
const ACTIVITY_TOKEN = "b2".repeat(32);
const KEY_ID = "TESTKEY123";
const TEAM_ID = "TEAM123456";
const apnsKey = generateKeyPairSync("ec", { namedCurve: "P-256" });

interface ApnsCall {
  host: string;
  token: string;
  headers: Record<string, string>;
  raw: string;
  aps: {
    event: "start" | "update" | "end";
    "content-state": LiveActivityState;
    "attributes-type"?: string;
    attributes?: { installation: string };
    alert?: { title: string; body: string };
    "dismissal-date"?: number;
    "stale-date"?: number;
    timestamp: number;
  };
}

/** 假 APNs：记录每次请求，并核对 provider token 是用 .p8 对应的公钥签的。 */
function fakeApns() {
  const calls: ApnsCall[] = [];
  const gone = new Set<string>();
  return {
    calls,
    gone,
    async outbound(request: Request) {
      const url = new URL(request.url);
      if (url.hostname !== "api.sandbox.push.apple.com" && url.hostname !== "api.push.apple.com")
        return new Response(null, { status: 599 });
      const [, , , token = ""] = url.pathname.split("/");
      const headers = Object.fromEntries(request.headers);
      const [header = "", claims = "", signature = ""] = (headers.authorization ?? "")
        .replace(/^bearer /, "")
        .split(".");
      const valid = verify(
        "sha256",
        Buffer.from(`${header}.${claims}`),
        { key: apnsKey.publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      );
      if (!valid) return Response.json({ reason: "InvalidProviderToken" }, { status: 403 });
      const raw = await request.text();
      calls.push({
        host: url.hostname,
        token,
        headers,
        raw,
        aps: (JSON.parse(raw) as { aps: ApnsCall["aps"] }).aps,
      });
      if (gone.has(token)) return Response.json({ reason: "Unregistered" }, { status: 410 });
      return new Response(null, { status: 200 });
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

async function signedRequest(
  service: TestService,
  environment: TestEnvironment,
  method: string,
  path: string,
  body: object | undefined,
) {
  const text = body === undefined ? "" : JSON.stringify(body);
  const timestamp = Date.now();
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
      ...(text && { "Content-Type": "application/json" }),
      Authorization: `${ENVIRONMENT_REQUEST_SCHEME} ${timestamp}.${signature}`,
    },
    ...(text && { body: text }),
  });
}

function entry(
  environmentId: string,
  address: string,
  state: "blocked" | "working" | "done",
): InboxEntry {
  const reference = { environmentId, coreId: "core", address };
  const since = Date.now();
  const request: InboxRequest = { reference, createdAt: 1, turn: 1, blockedAt: since };
  return {
    reference,
    group: state === "blocked" ? "attention" : state === "working" ? "active" : "done",
    state,
    title: SECRET_TITLE,
    agent: null,
    kind: state === "blocked" ? "question" : null,
    message: state === "blocked" ? SECRET_QUESTION : null,
    progress: null,
    since,
    turn: 1,
    parent: null,
    cwd: null,
    request: state === "blocked" ? request : null,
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

async function fixture() {
  const apns = fakeApns();
  const port = await freePort();
  const service = await startService({
    origin: `http://127.0.0.1:${port}`,
    port,
    outbound: (request) => apns.outbound(request),
    bindings: {
      APNS_KEY_ID: KEY_ID,
      APNS_TEAM_ID: TEAM_ID,
      APNS_PRIVATE_KEY: apnsKey.privateKey.export({ format: "pem", type: "pkcs8" }),
    },
  });
  cleanup.push(() => service.dispose());
  const d1 = await service.d1();
  await seedSigningKey(d1);
  const account = await createTestAccount(d1, { name: "ada" });
  const laptop = createEnvironment();
  const desktop = createEnvironment();
  expect((await link(service, account, laptop, "laptop")).status).toBe(200);
  expect((await link(service, account, desktop, "desktop")).status).toBe(200);
  return { service, apns, account, laptop, desktop };
}

/** 起一台真实电脑：Notifications 经网关上报。 */
function runComputer(service: TestService, environment: TestEnvironment, source: InboxSource) {
  const directory = mkdtempSync(join(tmpdir(), "sigo-live-activity-"));
  const notifications = new Notifications(directory, {
    gateway: {
      environmentId: environment.id,
      service: () => service.origin,
      sign: signWith(environment),
    },
  });
  const shutdown = new AbortController();
  const trusted = new Set(["phone"]);
  const running = notifications.run(
    source,
    () => [...trusted],
    { viewing: () => false, away: () => true, tail: async () => [] },
    shutdown.signal,
  );
  cleanup.push(async () => {
    shutdown.abort();
    await running;
    notifications.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { notifications, stop: () => shutdown.abort(), running };
}

async function putInstallation(
  service: TestService,
  account: TestAccount,
  installation: string,
  body: object,
) {
  return service.fetch(liveActivityInstallationPath(installation), {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${account.sessionToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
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

async function scheduled(service: TestService) {
  const worker = await service.miniflare.getWorker();
  await worker.scheduled({ cron: "*/5 * * * *" });
}

async function d1Dump(service: TestService) {
  const d1 = await service.d1();
  const reports = await d1.prepare("SELECT * FROM live_activity_reports").all();
  const installations = await d1.prepare("SELECT * FROM live_activity_installations").all();
  return JSON.stringify([reports.results, installations.results]);
}

test("两台电脑汇总成一个实时活动：只发计数和密文，启动、更新、归零结束、到期重开", async () => {
  const { service, apns, account, laptop, desktop } = await fixture();
  const installation = randomUUID();
  const displayKey = randomBytes(32);
  expect(
    (
      await putInstallation(service, account, installation, {
        apnsEnvironment: "sandbox",
        startToken: START_TOKEN,
      })
    ).status,
  ).toBe(200);

  const { source, set } = projection();
  const { notifications } = runComputer(service, laptop, source);
  notifications.register("phone", {
    registration: randomUUID(),
    encryptionKey: randomBytes(32).toString("base64"),
    token: "ExpoPushToken[live-activity-phone]",
    platform: "ios",
    liveActivity: { installation, displayKey: displayKey.toString("base64") },
  });

  // 第一个等你处理：push-to-start，priority 10，sandbox 主机。
  set([entry(laptop.id, "t1", "blocked")]);
  await expect.poll(() => apns.calls.length).toBe(1);
  const [start] = apns.calls;
  if (!start) throw new Error("Missing start push.");
  expect(start?.host).toBe("api.sandbox.push.apple.com");
  expect(start?.token).toBe(START_TOKEN);
  expect(start?.headers["apns-push-type"]).toBe("liveactivity");
  expect(start?.headers["apns-topic"]).toBe("sh.sigo.app.push-type.liveactivity");
  expect(start?.headers["apns-priority"]).toBe("10");
  expect(start?.aps.event).toBe("start");
  expect(start?.aps.alert).toEqual({ title: "Sigo", body: "1 item needs you" });
  expect(start?.aps["attributes-type"]).toBe("SigoActivityAttributes");
  expect(start?.aps.attributes).toEqual({ installation });
  const state = start.aps["content-state"];
  expect({ ...state, front: null }).toEqual({
    computers: 1,
    waiting: 1,
    working: 0,
    doneToday: 0,
    front: null,
  });
  expect(openFront(displayKey, installation, state.front!)).toEqual({
    title: SECRET_TITLE,
    message: SECRET_QUESTION,
  });

  // 手机拿到这个实时活动的更新 token：马上补发一次当前计数。
  expect(
    (
      await putInstallation(service, account, installation, {
        apnsEnvironment: "sandbox",
        activity: { token: ACTIVITY_TOKEN },
      })
    ).status,
  ).toBe(200);
  await expect.poll(() => apns.calls.length).toBe(2);
  expect(apns.calls[1]?.token).toBe(ACTIVITY_TOKEN);
  expect(apns.calls[1]?.aps.event).toBe("update");

  // 另一台电脑只有进行中：计数变了但等你处理没变，priority 5。
  const working = { waiting: 0, working: 1, doneToday: 0 };
  const report = (counts: typeof working) =>
    signedRequest(service, desktop, "PUT", pushGatewayPath(desktop.id, "live-activity"), {
      counts,
      front: null,
    });
  expect((await report(working)).status).toBe(200);
  await expect.poll(() => apns.calls.length).toBe(3);
  expect(apns.calls[2]?.headers["apns-priority"]).toBe("5");
  expect(apns.calls[2]?.aps["content-state"]).toMatchObject({
    computers: 2,
    waiting: 1,
    working: 1,
  });

  // 请求处理完、agent 完成：等你处理变化，priority 10；「今天完成」累计。
  set([entry(laptop.id, "t1", "done")]);
  await expect.poll(() => apns.calls.length).toBe(4);
  expect(apns.calls[3]?.headers["apns-priority"]).toBe("10");
  expect(apns.calls[3]?.aps["content-state"]).toEqual({
    computers: 2,
    waiting: 0,
    working: 1,
    doneToday: 1,
    front: null,
  });

  // 全部归零：不马上结束；归零满 30 分钟后由定时清扫发 end。
  expect((await report({ waiting: 0, working: 0, doneToday: 0 })).status).toBe(200);
  await expect.poll(() => apns.calls.length).toBe(5);
  await scheduled(service);
  expect(apns.calls.length).toBe(5);
  const d1 = await service.d1();
  await d1
    .prepare("UPDATE live_activity_installations SET zero_since = ?")
    .bind(Date.now() - 31 * 60 * 1000)
    .run();
  await scheduled(service);
  await expect.poll(() => apns.calls.length).toBe(6);
  const end = apns.calls[5];
  expect(end?.aps.event).toBe("end");
  expect(end?.token).toBe(ACTIVITY_TOKEN);
  expect(end?.aps["dismissal-date"]).toBeTypeOf("number");

  // 新请求：重新 push-to-start。
  set([entry(laptop.id, "t2", "blocked"), entry(laptop.id, "t1", "done")]);
  await expect.poll(() => apns.calls.length).toBe(7);
  expect(apns.calls[6]?.aps.event).toBe("start");
  expect(apns.calls[6]?.token).toBe(START_TOKEN);

  // 8 小时到期：系统已结束它；同一请求还在时不重开，有新请求才重开。
  await putInstallation(service, account, installation, {
    apnsEnvironment: "sandbox",
    activity: { token: ACTIVITY_TOKEN },
  });
  await expect.poll(() => apns.calls.length).toBe(8);
  await d1
    .prepare("UPDATE live_activity_installations SET started_at = ?")
    .bind(Date.now() - 9 * 60 * 60 * 1000)
    .run();
  await scheduled(service);
  expect(apns.calls.length).toBe(8);
  set([
    entry(laptop.id, "t3", "blocked"),
    entry(laptop.id, "t2", "blocked"),
    entry(laptop.id, "t1", "done"),
  ]);
  await expect.poll(() => apns.calls.length).toBe(9);
  expect(apns.calls[8]?.aps.event).toBe("start");
  expect(apns.calls[8]?.aps["content-state"].waiting).toBe(2);

  // APNs 请求和网关存下的数据里只有计数和密文。
  for (const call of apns.calls) {
    expect(call.raw).not.toContain(SECRET_TITLE);
    expect(call.raw).not.toContain(SECRET_QUESTION.slice(0, 6));
    expect(Object.keys(call.aps["content-state"]).toSorted()).toEqual([
      "computers",
      "doneToday",
      "front",
      "waiting",
      "working",
    ]);
  }
  const stored = await d1Dump(service);
  expect(stored).not.toContain(SECRET_TITLE);
  expect(stored).not.toContain(SECRET_QUESTION.slice(0, 6));
});

test("production 构建的安装走 production 主机；失效的 push-to-start token 被丢弃", async () => {
  const { service, apns, account, laptop } = await fixture();
  const installation = randomUUID();
  const gone = "c3".repeat(32);
  apns.gone.add(gone);
  await putInstallation(service, account, installation, {
    apnsEnvironment: "production",
    startToken: gone,
  });
  const report = () =>
    signedRequest(service, laptop, "PUT", pushGatewayPath(laptop.id, "live-activity"), {
      counts: { waiting: 1, working: 0, doneToday: 0 },
      front: null,
    });
  expect((await report()).status).toBe(200);
  expect(apns.calls.map(({ host }) => host)).toEqual(["api.push.apple.com"]);
  const d1 = await service.d1();
  const row = await d1.prepare("SELECT start_token FROM live_activity_installations").first();
  expect(row?.start_token).toBeNull();
});

test("只有本账号的会话能登记安装，环境签名不对的上报被拒", async () => {
  const { service, account, laptop } = await fixture();
  const installation = randomUUID();
  const anonymous = await service.fetch(liveActivityInstallationPath(installation), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apnsEnvironment: "sandbox", startToken: START_TOKEN }),
  });
  expect(anonymous.status).toBe(401);
  const invalid = await putInstallation(service, account, installation, {
    apnsEnvironment: "sandbox",
    startToken: "not-a-token",
  });
  expect(invalid.status).toBe(400);
  const stranger = createEnvironment();
  const forged = await signedRequest(
    service,
    stranger,
    "PUT",
    pushGatewayPath(laptop.id, "live-activity"),
    { counts: { waiting: 1, working: 0, doneToday: 0 }, front: null },
  );
  expect(forged.status).toBe(401);
});

test("电脑上报的计数：静音不计，稍后提醒中的不算等你处理，出错算等你处理，同一轮完成只算一次", async () => {
  const { service, laptop } = await fixture();
  const { source, set } = projection();
  runComputer(service, laptop, source);
  const muted = entry(laptop.id, "t1", "blocked");
  muted.mark = { ...muted.mark, muted: true };
  const snoozed = entry(laptop.id, "t2", "blocked");
  snoozed.mark = { ...snoozed.mark, snoozedUntil: Date.now() + 60_000 };
  const failed: InboxEntry = {
    ...entry(laptop.id, "t3", "working"),
    group: "attention",
    state: "error",
  };
  const mutedWorking = entry(laptop.id, "t4", "working");
  mutedWorking.mark = { ...mutedWorking.mark, muted: true };
  const done = entry(laptop.id, "t5", "done");
  const d1 = await service.d1();
  const row = async () =>
    d1
      .prepare("SELECT waiting, working, done_today, front_sealed FROM live_activity_reports")
      .first();

  set([muted, snoozed, failed, mutedWorking, done]);
  await expect.poll(row).toMatchObject({ waiting: 1, working: 0, done_today: 1 });
  // 没有登记展示密钥的手机：最前一条没有可用的密文。
  expect((await row())?.front_sealed).toBe("{}");

  // 同一轮完成又出现一次不重复计；另一个终端完成再加一。
  set([done, entry(laptop.id, "t6", "done")]);
  await expect.poll(row).toMatchObject({ waiting: 0, working: 0, done_today: 2 });
});

test("start 和 update 带 stale-date；登记安装的回应告诉 App 网关这边的实时活动是否还在", async () => {
  const { service, apns, account, laptop } = await fixture();
  const installation = randomUUID();
  const registered = async (body: object) => {
    const response = await putInstallation(service, account, installation, {
      apnsEnvironment: "sandbox",
      ...body,
    });
    expect(response.status).toBe(200);
    return response.json();
  };
  // 还没启动：App 回到前台时据此结束本地残留的实时活动。
  expect(await registered({ startToken: START_TOKEN })).toEqual({
    registered: true,
    active: false,
  });

  const { source, set } = projection();
  const { notifications } = runComputer(service, laptop, source);
  notifications.register("phone", {
    registration: randomUUID(),
    encryptionKey: randomBytes(32).toString("base64"),
    token: "ExpoPushToken[live-activity-phone]",
    platform: "ios",
    liveActivity: { installation, displayKey: randomBytes(32).toString("base64") },
  });
  set([entry(laptop.id, "t1", "blocked")]);
  await expect.poll(() => apns.calls.length).toBe(1);
  // App 没上报更新 token 时网关发不了 end：stale-date 让系统把过时的计数标成过期。
  const staleAfter = (LIVE_ACTIVITY_REPORT_TTL_MS + LIVE_ACTIVITY_IDLE_END_MS) / 1000;
  const [start] = apns.calls;
  if (!start) throw new Error("Missing start push.");
  expect(start.aps["stale-date"]).toBe(start.aps.timestamp + staleAfter);
  expect(await registered({})).toEqual({ registered: true, active: true });

  expect(await registered({ activity: { token: ACTIVITY_TOKEN } })).toEqual({
    registered: true,
    active: true,
  });
  await expect.poll(() => apns.calls.length).toBe(2);
  const update = apns.calls[1];
  if (!update) throw new Error("Missing update push.");
  expect(update.aps.event).toBe("update");
  expect(update.aps["stale-date"]).toBe(update.aps.timestamp + staleAfter);

  // 计数归零：网关还没发 end，但 App 回到前台时可以先在本地结束。
  set([]);
  await expect.poll(() => apns.calls.length).toBe(3);
  expect(await registered({})).toEqual({ registered: true, active: false });
});
