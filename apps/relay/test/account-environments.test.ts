import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";

import { afterEach, describe, test } from "vitest";

import { createTestAccount, type TestAccount } from "./accounts.ts";
import { startService, type TestService } from "./service.ts";

const WEB = "https://web.test";
const PATH = "/v1/account/environments";

interface TestEnvironment {
  id: string;
  publicKey: string;
  signingKey: KeyObject;
}

/** 环境身份：ECDSA P-256，raw 公钥（65 字节未压缩点）base64url，与 Companion 的 relay_identity 同形。 */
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

/** 持钥证明：环境私钥签 `Herdbeat environment link v1\0<服务 origin>\0<账号 id>\0<环境 id>`（P1363）。 */
function prove(environment: TestEnvironment, accountId: string, environmentId?: string) {
  const message = `Herdbeat environment link v1\0https://service.test\0${accountId}\0${environmentId ?? environment.id}`;
  return sign("sha256", Buffer.from(message), {
    key: environment.signingKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
}

async function link(
  service: TestService,
  account: TestAccount,
  environment: TestEnvironment,
  name = "vps-tokyo",
  proof?: string,
) {
  const response = await service.fetch(PATH, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${account.sessionToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      environmentId: environment.id,
      publicKey: environment.publicKey,
      name,
      proof: proof ?? prove(environment, account.accountId),
    }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function list(service: TestService, account: TestAccount) {
  const response = await service.fetch(PATH, {
    headers: { Origin: WEB, Authorization: `Bearer ${account.sessionToken}` },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), WEB);
  return (await response.json()) as {
    quota: number;
    environments: { id: string; name: string; linkedAt: string }[];
  };
}

// Seam 1：Companion 用账号会话登记 EnvironmentLink，Web 按账号列出环境。
describe("账号下的环境", () => {
  let service: TestService | undefined;
  afterEach(async () => {
    await service?.dispose();
    service = undefined;
  });

  test("登记后环境归属当前账号，只出现在该账号的「我的电脑」里", async () => {
    service = await startService();
    const d1 = await service.d1();
    const owner = await createTestAccount(d1);
    const other = await createTestAccount(d1);
    const environment = createEnvironment();

    const linked = await link(service, owner, environment);
    assert.deepEqual(linked, { status: 200, body: { environmentId: environment.id } });
    const listed = await list(service, owner);
    assert.equal(listed.quota, 3);
    assert.deepEqual(
      listed.environments.map(({ id, name }) => ({ id, name })),
      [{ id: environment.id, name: "vps-tokyo" }],
    );
    assert.ok(Math.abs(Date.parse(listed.environments[0]?.linkedAt ?? "") - Date.now()) < 60_000);
    assert.deepEqual((await list(service, other)).environments, []);
  });

  test("同一环境重新登录保持幂等并更新名字；其他账号不能抢占", async () => {
    service = await startService();
    const d1 = await service.d1();
    const owner = await createTestAccount(d1);
    const other = await createTestAccount(d1);
    const environment = createEnvironment();
    await link(service, owner, environment);

    assert.equal((await link(service, owner, environment, "vps-osaka")).status, 200);
    assert.deepEqual(
      (await list(service, owner)).environments.map(({ name }) => name),
      ["vps-osaka"],
    );
    assert.deepEqual(await link(service, other, environment), {
      status: 409,
      body: { error: "environment_taken" },
    });
    assert.deepEqual((await list(service, other)).environments, []);
  });

  test("超出电脑配额时拒绝新环境并给出配额；已挂的环境仍可重新登录", async () => {
    service = await startService({ bindings: { HERDBEAT_ENVIRONMENT_QUOTA: "2" } });
    const account = await createTestAccount(await service.d1());
    const first = createEnvironment();
    await link(service, account, first);
    await link(service, account, createEnvironment());

    assert.deepEqual(await link(service, account, createEnvironment()), {
      status: 403,
      body: { error: "quota_reached", quota: 2 },
    });
    assert.equal((await link(service, account, first)).status, 200);
    assert.equal((await list(service, account)).environments.length, 2);
  });

  test("没有会话、会话过期或持钥证明不符时拒绝登记", async () => {
    service = await startService();
    const d1 = await service.d1();
    const account = await createTestAccount(d1);
    const expired = await createTestAccount(d1, { expiresInMs: -1000 });
    const environment = createEnvironment();

    const anonymous = await service.fetch(PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(anonymous.status, 401);
    assert.equal((await link(service, expired, environment)).status, 401);

    // 证明签给了别的账号、别的环境，或由别的密钥签出，都不能登记。
    const stranger = createEnvironment();
    for (const proof of [
      prove(environment, expired.accountId),
      prove(environment, account.accountId, randomUUID()),
      prove(stranger, account.accountId, environment.id),
    ])
      assert.deepEqual(await link(service, account, environment, "x", proof), {
        status: 400,
        body: { error: "invalid_proof" },
      });
    assert.deepEqual(await link(service, account, environment, ""), {
      status: 400,
      body: { error: "invalid_request" },
    });
    assert.deepEqual((await list(service, account)).environments, []);
  });

  test("只给 Web origin 开 CORS 预检", async () => {
    service = await startService();
    const preflight = (origin: string) =>
      service!.fetch(PATH, {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "GET" },
      });
    const allowed = await preflight(WEB);
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get("access-control-allow-origin"), WEB);
    assert.match(allowed.headers.get("access-control-allow-headers") ?? "", /Authorization/);
    assert.equal((await preflight("https://evil.test")).status, 403);
  });
});
