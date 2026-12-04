import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  createTestAccount,
  seedSigningKey,
  signWithTestKey,
  type TestAccount,
} from "../../apps/relay/test/accounts.ts";
import { createEnvironment, link } from "../../apps/relay/test/environments.ts";
import { signInAs, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runLogin } from "./companion-fixture.ts";
import {
  createDevice,
  environmentRequest,
  proveDevice,
  proveGrant,
  type EnvironmentTarget,
  type TestDevice,
} from "./environment-client.ts";

// Seam 2: real Companion (linked to account via `sigo login`) + local Worker + account fixture. Devices handshake end-to-end with the environment via Relay,
// presenting a BootstrapGrant and proof-of-possession in the encrypted tunnel; Access redeems it into TrustedDevice and AccessSession.
// Rejection cases (replay, wrong `aud` environment, `cnf` mismatching device key, other account) all hit real Companion.

test.describe.configure({ mode: "serial" });
test.setTimeout(60_000);

let site: AccountSite;
let root: string;
let companion: ReturnType<typeof runCompanion>;
let owner: TestAccount;
let target: EnvironmentTarget;

async function accountToken(account: TestAccount) {
  const response = await site.service.fetch("/api/auth/token", {
    headers: { Authorization: `Bearer ${account.sessionToken}` },
  });
  return ((await response.json()) as { token: string }).token;
}

async function requestGrant(account: TestAccount, environmentId: string, device: TestDevice) {
  const response = await site.service.fetch(`/v1/account/environments/${environmentId}/grant`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${account.sessionToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ key: device.key }),
  });
  return { status: response.status, body: (await response.json()) as { grant?: string } };
}

async function grantFor(device: TestDevice, environmentId = target.environmentId) {
  const { status, body } = await requestGrant(owner, environmentId, device);
  expect(status).toBe(200);
  if (!body.grant) throw new Error("Missing grant.");
  return body.grant;
}

/** Present the grant inside the tunnel by fetching and signing a grant-purpose challenge first. */
async function redeem(device: TestDevice, grant: string) {
  const proof = await proveGrant(target, device);
  return environmentRequest(target, "/api/grant", { ...proof, grant });
}

async function connect(device: TestDevice) {
  return environmentRequest(target, "/api/connect", await proveDevice(target, device, "connect"));
}

test.beforeAll(async ({ browser }) => {
  root = mkdtempSync("/tmp/hb-grant-");
  site = await startAccountSite();
  const d1 = await site.service.d1();
  // Fixed signing key must be seeded before the Service signs its first JWT so forged-token tests can sign with the same key.
  await seedSigningKey(d1);
  owner = await createTestAccount(d1, { name: "ada" });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    SIGO_SERVICE_ORIGIN: site.service.origin.origin,
  };
  delete env.SIGO_RELAY_ORIGIN;
  const page = await browser.newPage();
  await signInAs(page, site.service, owner.sessionToken);
  const login = runLogin(env);
  await page.goto((await login.verification).href);
  await page.getByRole("button", { name: "Confirm sign-in" }).click();
  const result = await login.exit;
  expect(result.code, result.output).toBe(0);
  await page.close();

  companion = runCompanion({
    ...env,
    HC_SOCKET: join(root, "missing-core.sock"),
    SIGO_PORT: "0",
  });
  await companion.origin;
  let environment: { id: string; publicKey: string } | undefined;
  await expect(async () => {
    const response = await site.service.fetch("/v1/account/environments", {
      headers: { Authorization: `Bearer ${owner.sessionToken}` },
    });
    const body = (await response.json()) as {
      environments: { id: string; publicKey: string; online: boolean }[];
    };
    expect(body.environments[0]?.online).toBe(true);
    environment = body.environments[0];
  }).toPass({ timeout: 20_000 });
  if (!environment) throw new Error("Missing environment.");
  target = {
    service: site.service.origin,
    webOrigin: site.service.webOrigin,
    environmentId: environment.id,
    pin: environment.publicKey,
    accountToken: await accountToken(owner),
  };
});

test.afterAll(async () => {
  await companion?.stop();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
});

test("grant 兑换成 AccessSession；已受信设备之后凭自己的密钥直接连接", async () => {
  const device = await createDevice();
  expect((await connect(device)).status).toBe(401);

  const trusted = await redeem(device, await grantFor(device));
  expect(trusted.status).toBe(200);
  expect(trusted.session).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const session = trusted.session ?? null;
  const devices = await environmentRequest(
    target,
    "/api/devices",
    await proveDevice(target, device, "devices", session),
    session,
  );
  expect(devices.status).toBe(200);
  expect((devices.body as { devices: unknown[] }).devices).toHaveLength(1);

  // Present no grant: exchange device key directly for a fresh AccessSession.
  const again = await connect(device);
  expect(again.status).toBe(200);
  expect(again.session).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(again.session).not.toBe(session);
});

test("同一张 grant 重放被拒", async () => {
  const device = await createDevice();
  const grant = await grantFor(device);
  expect((await redeem(device, grant)).status).toBe(200);
  const replayed = await redeem(device, grant);
  expect(replayed.status).toBe(403);
  expect(replayed.body).toEqual({ error: "invalid_grant" });
  expect(replayed.session).toBeUndefined();
});

test("aud 指向别的环境的 grant 被拒", async () => {
  // Another computer on the same account: Relay signs a grant for it normally, but it cannot be redeemed against this computer.
  const elsewhere = createEnvironment();
  expect((await link(site.service, owner, elsewhere, "other-box")).status).toBe(200);
  const device = await createDevice();
  const rejected = await redeem(device, await grantFor(device, elsewhere.id));
  expect(rejected.status).toBe(403);
  expect(rejected.body).toEqual({ error: "invalid_grant" });
  expect((await connect(device)).status).toBe(401);
});

test("cnf 与出示证明的设备密钥不符的 grant 被拒", async () => {
  const holder = await createDevice();
  const thief = await createDevice();
  const rejected = await redeem(thief, await grantFor(holder));
  expect(rejected.status).toBe(403);
  expect(rejected.body).toEqual({ error: "invalid_grant" });
  expect((await connect(thief)).status).toBe(401);
});

test("其他账号申请 grant 被中继拒绝；即使拿到给别的账号签的 grant 也被环境拒绝", async () => {
  const other = await createTestAccount(await site.service.d1(), { name: "mallory" });
  const device = await createDevice();
  expect((await requestGrant(other, target.environmentId, device)).status).toBe(404);

  // Only occurs if the Service is compromised or mis-signs: a grant signed by the Service key for another account's `sub`, with all other claims valid.
  const thumbprint = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      `{"crv":"P-256","kty":"EC","x":"${device.key.x}","y":"${device.key.y}"}`,
    ),
  );
  const now = Math.floor(Date.now() / 1000);
  const forged = await signWithTestKey(
    {
      iss: site.service.origin.origin,
      sub: other.accountId,
      aud: target.environmentId,
      jti: crypto.randomUUID(),
      iat: now,
      exp: now + 60,
      cnf: { jkt: Buffer.from(thumbprint).toString("base64url") },
    },
    "sigo-grant+jwt",
  );
  const rejected = await redeem(device, forged);
  expect(rejected.status).toBe(403);
  expect(rejected.body).toEqual({ error: "invalid_grant" });

  // Control check: a grant signed by the same fixture with the owning account's `sub` redeems cleanly, proving rejection is solely due to account mismatch.
  const genuine = await signWithTestKey(
    {
      iss: site.service.origin.origin,
      sub: owner.accountId,
      aud: target.environmentId,
      jti: crypto.randomUUID(),
      iat: now,
      exp: now + 60,
      cnf: { jkt: Buffer.from(thumbprint).toString("base64url") },
    },
    "sigo-grant+jwt",
  );
  expect((await redeem(device, genuine)).status).toBe(200);
});

test("账号 JWT 不能当 grant 用：typ 与 aud 都不是 grant 的", async () => {
  const device = await createDevice();
  const rejected = await redeem(device, target.accountToken);
  expect(rejected.status).toBe(403);
  expect(rejected.body).toEqual({ error: "invalid_grant" });
});
