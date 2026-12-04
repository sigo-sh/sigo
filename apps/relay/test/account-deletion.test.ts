import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { afterEach, describe, test } from "vitest";

import { createTestAccount, createTestSession, type TestAccount } from "./accounts.ts";
import { createEnvironment, link } from "./environments.ts";
import { startService, type TestService } from "./service.ts";

const WEB = "https://web.test";

function bearer(token: string) {
  return { Origin: WEB, Authorization: `Bearer ${token}` };
}

/** "Delete account" on Web: better-auth delete-user with Bearer session. */
function deleteAccount(service: TestService, token: string) {
  return service.fetch("/api/auth/delete-user", {
    method: "POST",
    headers: { ...bearer(token), "Content-Type": "application/json" },
    body: "{}",
  });
}

/** Add a GitHub identity row to simulate a real sign-in record. */
async function addIdentity(service: TestService, account: TestAccount) {
  const now = Date.now();
  await (
    await service.d1()
  )
    .prepare(
      "INSERT INTO account_identities (id, account_id, provider_id, provider_account_id, created_at, updated_at) VALUES (?, ?, 'github', ?, ?, ?)",
    )
    .bind(randomUUID(), account.accountId, randomUUID(), now, now)
    .run();
}

/** Remaining row counts for the account across tables; account deletion removes rows, so verify in the DB. */
async function rowsOf(service: TestService, accountId: string) {
  const d1 = await service.d1();
  const count = async (table: string, column: string) =>
    (
      await d1
        .prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`)
        .bind(accountId)
        .first<{ n: number }>()
    )?.n;
  return {
    accounts: await count("accounts", "id"),
    account_sessions: await count("account_sessions", "account_id"),
    account_identities: await count("account_identities", "account_id"),
    device_authorizations: await count("device_authorizations", "account_id"),
    environment_links: await count("environment_links", "account_id"),
  };
}

/** Request a device code and claim it with an Account session (what happens when Web opens the approval page). */
async function claimDeviceCode(service: TestService, account: TestAccount) {
  const code = await service.fetch("/api/auth/device/code", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: "sigo-cli" }),
  });
  const { user_code: userCode } = (await code.json()) as { user_code: string };
  const review = await service.fetch(`/api/auth/device?user_code=${userCode}`, {
    headers: bearer(account.sessionToken),
  });
  assert.equal(review.status, 200);
  return userCode;
}

// Seam 1: account deletion. Miniflare runs the built Worker with D1 applying committed migrations, no database mocks.
describe("删除账号", () => {
  let service: TestService | undefined;
  afterEach(async () => {
    await service?.dispose();
    service = undefined;
  });

  test("删号连带解除全部 EnvironmentLink，删除会话、登录身份与设备码；其他账号不受影响", async () => {
    service = await startService();
    const d1 = await service.d1();
    const owner = await createTestAccount(d1, { name: "ada" });
    const other = await createTestAccount(d1, { name: "grace" });
    await addIdentity(service, owner);
    await createTestSession(d1, owner.accountId);
    await claimDeviceCode(service, owner);
    for (const environment of [createEnvironment(), createEnvironment()])
      assert.equal((await link(service, owner, environment)).status, 200);
    const kept = createEnvironment();
    assert.equal((await link(service, other, kept)).status, 200);
    assert.deepEqual(await rowsOf(service, owner.accountId), {
      accounts: 1,
      account_sessions: 2,
      account_identities: 1,
      device_authorizations: 1,
      environment_links: 2,
    });

    const response = await deleteAccount(service, owner.sessionToken);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), WEB);

    assert.deepEqual(await rowsOf(service, owner.accountId), {
      accounts: 0,
      account_sessions: 0,
      account_identities: 0,
      device_authorizations: 0,
      environment_links: 0,
    });
    const listed = await service.fetch("/v1/account/environments", {
      headers: bearer(other.sessionToken),
    });
    const { environments } = (await listed.json()) as { environments: { id: string }[] };
    assert.deepEqual(
      environments.map((environment) => environment.id),
      [kept.id],
    );
  });

  test("删号后该账号的任何会话都换不到账号 JWT、读不到账号，也不能登记环境或认领设备码", async () => {
    service = await startService();
    const d1 = await service.d1();
    const account = await createTestAccount(d1);
    const otherDevice = await createTestSession(d1, account.accountId);
    assert.equal(
      (await service.fetch("/api/auth/token", { headers: bearer(otherDevice) })).status,
      200,
    );

    assert.equal((await deleteAccount(service, account.sessionToken)).status, 200);

    for (const token of [account.sessionToken, otherDevice]) {
      const session = await service.fetch("/api/auth/get-session", { headers: bearer(token) });
      assert.equal(await session.json(), null);
      assert.equal(
        (await service.fetch("/api/auth/token", { headers: bearer(token) })).status,
        401,
      );
      const listed = await service.fetch("/v1/account/environments", { headers: bearer(token) });
      assert.equal(listed.status, 401);
      const linked = await link(service, { ...account, sessionToken: token }, createEnvironment());
      assert.deepEqual(linked, { status: 401, body: { error: "session_required" } });
      assert.equal((await deleteAccount(service, token)).status, 401);
    }
    // Device code confirmation page: sessions of a deleted account cannot claim or approve short codes.
    const code = await service.fetch("/api/auth/device/code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: "sigo-cli" }),
    });
    const { user_code: userCode } = (await code.json()) as { user_code: string };
    const approve = await service.fetch("/api/auth/device/approve", {
      method: "POST",
      headers: { ...bearer(otherDevice), "Content-Type": "application/json" },
      body: JSON.stringify({ userCode }),
    });
    assert.equal(approve.status, 401);
  });

  test("会话签发超过一天时拒绝删号，账号和环境链接原样保留", async () => {
    service = await startService();
    const d1 = await service.d1();
    const account = await createTestAccount(d1);
    assert.equal((await link(service, account, createEnvironment())).status, 200);
    await d1
      .prepare("UPDATE account_sessions SET created_at = ? WHERE token = ?")
      .bind(Date.now() - 25 * 60 * 60 * 1000, account.sessionToken)
      .run();

    const response = await deleteAccount(service, account.sessionToken);
    assert.equal(response.status, 400);
    assert.equal(((await response.json()) as { code: string }).code, "SESSION_EXPIRED");
    assert.deepEqual(await rowsOf(service, account.accountId), {
      accounts: 1,
      account_sessions: 1,
      account_identities: 0,
      device_authorizations: 0,
      environment_links: 1,
    });
  });

  test("环境本机查询链接：删号前仍挂在账号上，删号后得到已解除；账号不符同样视为已解除", async () => {
    service = await startService();
    const account = await createTestAccount(await service.d1());
    const environment = createEnvironment();
    assert.equal((await link(service, account, environment)).status, 200);
    const status = async (accountId: string) => {
      const response = await service!.fetch("/v1/environment-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environmentId: environment.id, accountId }),
      });
      return { status: response.status, body: await response.json() };
    };
    assert.deepEqual(await status(account.accountId), { status: 200, body: { linked: true } });
    assert.deepEqual(await status(randomUUID()), { status: 200, body: { linked: false } });

    assert.equal((await deleteAccount(service, account.sessionToken)).status, 200);
    assert.deepEqual(await status(account.accountId), { status: 200, body: { linked: false } });

    const invalid = await service.fetch("/v1/environment-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ environmentId: "../x" }),
    });
    assert.deepEqual(
      { status: invalid.status, body: await invalid.json() },
      { status: 400, body: { error: "invalid_request" } },
    );
  });
});
