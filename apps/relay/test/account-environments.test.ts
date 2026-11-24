import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { afterEach, describe, test } from "vitest";

import { createTestAccount, type TestAccount } from "./accounts.ts";
import { createEnvironment, link, prove } from "./environments.ts";
import { startService, type TestService } from "./service.ts";

const WEB = "https://web.test";
const PATH = "/v1/account/environments";

async function list(service: TestService, account: TestAccount) {
  const response = await service.fetch(PATH, {
    headers: { Origin: WEB, Authorization: `Bearer ${account.sessionToken}` },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), WEB);
  return (await response.json()) as {
    quota: number;
    environments: { id: string; name: string; publicKey: string; linkedAt: string }[];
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
    // 环境公钥随列表下发，设备打开环境时用它核对端到端握手。
    assert.deepEqual(
      listed.environments.map(({ id, name, publicKey }) => ({ id, name, publicKey })),
      [{ id: environment.id, name: "vps-tokyo", publicKey: environment.publicKey }],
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

  test("「我的电脑」按 cf-connecting-ip 限流：同一 IP 一分钟内超过 120 次被拒（429），其他 IP 不受影响", async () => {
    service = await startService();
    const owner = await createTestAccount(await service.d1());
    const attempt = (ip: string) =>
      service!.fetch(PATH, {
        ip,
        headers: { Origin: WEB, Authorization: `Bearer ${owner.sessionToken}` },
      });
    const statuses = new Set<number>();
    for (let index = 0; index < 120; index++) statuses.add((await attempt("203.0.113.7")).status);
    assert.deepEqual([...statuses], [200]);
    const limited = await attempt("203.0.113.7");
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("access-control-allow-origin"), WEB);
    assert.deepEqual(await limited.json(), { error: "rate_limited" });
    assert.equal((await attempt("203.0.113.8")).status, 200);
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
