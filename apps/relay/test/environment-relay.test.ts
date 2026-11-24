import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";

import { afterEach, describe, test } from "vitest";

import { createTestAccount, seedSigningKey, type TestAccount } from "./accounts.ts";
import { startService, type TestService } from "./service.ts";

// Seam 1：Companion 用环境私钥签中继下发的挑战接入 EnvironmentRelay；「我的电脑」据此显示在线、延迟和上次在线。
// 浏览器侧用账号 JWT（JWKS 本地验签）接入同一环境。全部经 Worker 的 fetch 入口，D1 套已提交迁移。

const WEB = "https://web.test";
const RELAY_PROTOCOL = "herdbeat-v1";

interface TestEnvironment {
  id: string;
  publicKey: string;
  signingKey: KeyObject;
}

function createEnvironment(): TestEnvironment {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const raw = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x ?? "", "base64url"),
    Buffer.from(jwk.y ?? "", "base64url"),
  ]);
  return { id: randomUUID(), publicKey: raw.toString("base64url"), signingKey: privateKey };
}

/** 挂到账号：直接写 environment_links，等同 `herdbeat login` 完成后的状态（登记流程由 HERD-37 的测试覆盖）。 */
async function linkTo(service: TestService, account: TestAccount, environment: TestEnvironment) {
  await (
    await service.d1()
  )
    .prepare(
      "INSERT INTO environment_links (environment_id, account_id, public_key, name, linked_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(environment.id, account.accountId, environment.publicKey, "vps-tokyo", Date.now())
    .run();
}

/** 挑战签名内容按规格写成字面量，不复用实现。 */
function answer(environment: TestEnvironment, nonce: string, signer = environment.signingKey) {
  return sign("sha256", Buffer.from(`Herdbeat relay v1 companion\0${environment.id}\0${nonce}`), {
    key: signer,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
}

interface Socket {
  messages: string[];
  closed: Promise<{ code: number; reason: string }>;
  next(): Promise<string>;
  send(message: string): void;
  close(): void;
}

async function openSocket(
  service: TestService,
  path: string,
  protocols: string[],
): Promise<{ status: number; socket?: Socket }> {
  const response = await service.miniflare.dispatchFetch(new URL(path, service.origin).href, {
    headers: {
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": protocols.join(", "),
      Origin: WEB,
    },
  });
  const ws = response.webSocket;
  if (response.status !== 101 || !ws) return { status: response.status };
  const messages: string[] = [];
  const waiters: ((message: string) => void)[] = [];
  ws.addEventListener("message", ({ data }) => {
    const text = typeof data === "string" ? data : new TextDecoder().decode(data);
    const waiter = waiters.shift();
    if (waiter) waiter(text);
    else messages.push(text);
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    ws.addEventListener("close", ({ code, reason }) => resolve({ code, reason })),
  );
  ws.accept();
  return {
    status: 101,
    socket: {
      messages,
      closed,
      next: () => {
        const queued = messages.shift();
        if (queued !== undefined) return Promise.resolve(queued);
        return new Promise((resolve) => waiters.push(resolve));
      },
      send: (message) => ws.send(message),
      close: () => ws.close(1000),
    },
  };
}

function companionPath(environment: TestEnvironment, key = environment.publicKey) {
  return `/v1/environments/${environment.id}/companion?key=${key}`;
}

/** 完整接入：读挑战、签名、等中继确认。 */
async function connect(service: TestService, environment: TestEnvironment) {
  const { status, socket } = await openSocket(service, companionPath(environment), [
    RELAY_PROTOCOL,
  ]);
  assert.equal(status, 101);
  assert.ok(socket);
  const challenge = await socket.next();
  assert.match(challenge, /^challenge [A-Za-z0-9_-]{43}$/);
  socket.send("proof " + answer(environment, challenge.slice("challenge ".length)));
  assert.equal(await socket.next(), "ready");
  return socket;
}

interface ListedEnvironment {
  id: string;
  online: boolean;
  latencyMs: number | null;
  lastSeenAt: string | null;
}

async function listed(service: TestService, account: TestAccount): Promise<ListedEnvironment[]> {
  const response = await service.fetch("/v1/account/environments", {
    headers: { Origin: WEB, Authorization: `Bearer ${account.sessionToken}` },
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as { environments: ListedEnvironment[] };
  return body.environments;
}

async function accountJwt(service: TestService, account: TestAccount) {
  const response = await service.fetch("/api/auth/token", {
    headers: { Authorization: `Bearer ${account.sessionToken}` },
  });
  assert.equal(response.status, 200);
  return ((await response.json()) as { token: string }).token;
}

async function eventually<T>(read: () => Promise<T>, accept: (value: T) => boolean) {
  const deadline = Date.now() + 5000;
  let value = await read();
  while (!accept(value) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    value = await read();
  }
  return value;
}

describe("Companion 用环境密钥接入中继", () => {
  let service: TestService | undefined;
  afterEach(async () => {
    await service?.dispose();
    service = undefined;
  });

  test("正确签名接入后「我的电脑」显示在线和延迟；断开后显示离线和上次在线", async () => {
    service = await startService();
    const account = await createTestAccount(await service.d1());
    const environment = createEnvironment();
    await linkTo(service, account, environment);

    const [never] = await listed(service, account);
    assert.deepEqual(
      {
        id: never?.id,
        online: never?.online,
        latencyMs: never?.latencyMs,
        lastSeenAt: never?.lastSeenAt,
      },
      { id: environment.id, online: false, latencyMs: null, lastSeenAt: null },
    );

    const socket = await connect(service, environment);
    const [online] = await listed(service, account);
    assert.equal(online?.online, true);
    assert.equal(typeof online?.latencyMs, "number");

    // Companion 按心跳上报到中继的往返时间。
    socket.send("latency 37");
    const reported = await eventually(
      () => listed(service!, account),
      ([entry]) => entry?.latencyMs === 37,
    );
    assert.equal(reported[0]?.latencyMs, 37);

    socket.close();
    await socket.closed;
    const [offline] = await eventually(
      () => listed(service!, account),
      ([entry]) => entry !== undefined && !entry.online,
    );
    assert.equal(offline?.online, false);
    assert.equal(offline?.latencyMs, null);
    assert.ok(Math.abs(Date.parse(offline?.lastSeenAt ?? "") - Date.now()) < 60_000);
  });

  test("签名错误、签名者不是登记的密钥时中继关闭连接，环境保持离线", async () => {
    service = await startService();
    const account = await createTestAccount(await service.d1());
    const environment = createEnvironment();
    await linkTo(service, account, environment);

    for (const proof of [
      (nonce: string) =>
        answer(environment, nonce.slice(0, -1) + (nonce.endsWith("A") ? "B" : "A")),
      (nonce: string) => answer(environment, nonce, createEnvironment().signingKey),
      () => "A".repeat(86),
    ]) {
      const { socket } = await openSocket(service, companionPath(environment), [RELAY_PROTOCOL]);
      assert.ok(socket);
      const challenge = await socket.next();
      socket.send("proof " + proof(challenge.slice("challenge ".length)));
      assert.deepEqual(await socket.closed, { code: 1008, reason: "Invalid environment proof" });
      assert.equal((await listed(service, account))[0]?.online, false);
    }
  });

  test("未登记的环境和换了密钥的环境在升级前被拒", async () => {
    service = await startService();
    const account = await createTestAccount(await service.d1());
    const environment = createEnvironment();

    const unlinked = await openSocket(service, companionPath(environment), [RELAY_PROTOCOL]);
    assert.equal(unlinked.status, 404);

    await linkTo(service, account, environment);
    // 同一环境 id 换了一把新钥（例如状态目录被重建）：不能凭新钥重链。
    const replaced = createEnvironment();
    const rekeyed = await openSocket(
      service,
      companionPath({ ...replaced, id: environment.id }, replaced.publicKey),
      [RELAY_PROTOCOL],
    );
    assert.equal(rekeyed.status, 409);
    assert.equal((await listed(service, account))[0]?.online, false);
  });

  test("新接入的 Companion 顶替旧连接", async () => {
    service = await startService();
    const account = await createTestAccount(await service.d1());
    const environment = createEnvironment();
    await linkTo(service, account, environment);

    const first = await connect(service, environment);
    await connect(service, environment);
    assert.equal((await first.closed).code, 1012);
    assert.equal((await listed(service, account))[0]?.online, true);
  });
});

describe("浏览器用账号 JWT 接入环境", () => {
  let service: TestService | undefined;
  afterEach(async () => {
    await service?.dispose();
    service = undefined;
  });

  test("环境所属账号的 JWT 能开隧道；其他账号或篡改的 JWT 被拒", async () => {
    service = await startService();
    const d1 = await service.d1();
    await seedSigningKey(d1);
    const owner = await createTestAccount(d1);
    const other = await createTestAccount(d1);
    const environment = createEnvironment();
    await linkTo(service, owner, environment);
    const companion = await connect(service, environment);
    const path = `/v1/environments/${environment.id}/browser`;

    const ownerJwt = await accountJwt(service, owner);
    const opened = await openSocket(service, path, [RELAY_PROTOCOL, ownerJwt]);
    assert.equal(opened.status, 101);
    // 中继把隧道 id 交给 Companion，由它再连 /tunnel/<id>。
    assert.match(await companion.next(), /^[0-9a-f-]{36}$/);

    const stranger = await openSocket(service, path, [
      RELAY_PROTOCOL,
      await accountJwt(service, other),
    ]);
    assert.equal(stranger.status, 403);
    // 改签名中段的一个字符：末尾字符只有高 2 位有效，改它可能不改变签名字节（偶发假通过）。
    const at = ownerJwt.length - 20;
    const forged =
      ownerJwt.slice(0, at) + (ownerJwt[at] === "A" ? "B" : "A") + ownerJwt.slice(at + 1);
    assert.equal((await openSocket(service, path, [RELAY_PROTOCOL, forged])).status, 401);
  });
});
