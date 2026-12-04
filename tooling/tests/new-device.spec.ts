import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, test, type Page } from "@playwright/test";

import { createTestAccount, type TestAccount } from "../../apps/relay/test/accounts.ts";
import { signInAs, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runDevices, runLogin } from "./companion-fixture.ts";
import { captureScreen, startCore } from "./core-fixture.ts";
import {
  createDevice,
  environmentRequest,
  proveDevice,
  proveGrant,
  type EnvironmentTarget,
  type TestDevice,
} from "./environment-client.ts";

// Seam 2：真实 Companion（`sigo login` 挂到账号）+ 隔离 core（SIGO_TEST_HC 时为真实 core，否则协议夹具）
// + 本地 Worker。新设备经账号代签的 grant 接入后，环境本机与受信的 Web 都看到「新设备已连接」；
// 「不是我，撤销」和 `sigo devices revoke` 都让该设备的会话立即断开，并删除它的推送登记。

test.describe.configure({ mode: "serial" });
test.setTimeout(90_000);

let root: string;
let site: AccountSite;
let core: Awaited<ReturnType<typeof startCore>>;
let companion: ReturnType<typeof runCompanion>;
let env: NodeJS.ProcessEnv;
let owner: TestAccount;
let target: EnvironmentTarget;
let remoteHref: string;
let trusted: Page;

async function accountToken(account: TestAccount) {
  const response = await site.service.fetch("/api/auth/token", {
    headers: { Authorization: `Bearer ${account.sessionToken}` },
  });
  return ((await response.json()) as { token: string }).token;
}

/** 模拟手机或平板：请中继代签 grant，在隧道里连同设备名称与类型出示，拿到 AccessSession。 */
async function joinAs(device: TestDevice, label: { name: string; kind: string }) {
  const response = await site.service.fetch(
    `/v1/account/environments/${target.environmentId}/grant`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${owner.sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ key: device.key }),
    },
  );
  const { grant } = (await response.json()) as { grant: string };
  const proof = await proveGrant(target, device);
  return environmentRequest(target, "/api/grant", { ...proof, grant, device: label });
}

function newDeviceNotice(page: Page, name: string) {
  return page
    .getByRole("status")
    .filter({ hasText: `${name} just connected to this computer through your account` });
}

function pushRegistrations() {
  const db = new DatabaseSync(join(root, "state", "notifications.sqlite"), {
    readOnly: true,
    // Companion 的推送循环可能正在写：等锁释放，不当作失败。
    timeout: 5000,
  });
  try {
    return db.prepare("SELECT count(*) AS count FROM registrations").get()?.count;
  } finally {
    db.close();
  }
}

test.beforeAll(async ({ browser }) => {
  // 真实 core 的 socket 路径有长度上限，用短的 /tmp 根目录。
  root = mkdtempSync("/tmp/hb-nd-");
  core = await startCore(join(root, "core"), "device-probe");
  site = await startAccountSite({ persistRoot: join(root, "service") });
  owner = await createTestAccount(await site.service.d1(), { name: "ada" });
  env = {
    ...process.env,
    HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    SIGO_SERVICE_ORIGIN: site.service.origin.origin,
  };
  delete env.SIGO_RELAY_ORIGIN;
  trusted = await browser.newPage();
  await signInAs(trusted, site.service, owner.sessionToken);
  const login = runLogin(env);
  await trusted.goto((await login.verification).href);
  await trusted.getByRole("button", { name: "Confirm sign-in" }).click();
  const linked = await login.exit;
  expect(linked.code, linked.output).toBe(0);

  companion = runCompanion({ ...env, HC_SOCKET: core.socketPath, SIGO_PORT: "0" });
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
  const href = new URL(site.entry);
  href.pathname = `/computers/${environment.id}`;
  remoteHref = href.href;

  // 第一台受信设备：用账号打开电脑，经 grant 接入。
  await trusted.goto(remoteHref);
  await expect(trusted.getByRole("link", { name: "device-probe" })).toBeVisible();
});

test.afterAll(async () => {
  await Promise.all([companion?.stop(), site?.dispose(), core?.stop()]);
  if (root) rmSync(root, { recursive: true, force: true });
});

test("new device triggers local and Web notices; Not me, revoke terminates session and removes push registration", async () => {
  const phone = await createDevice();
  const joined = await joinAs(phone, { name: "Pixel 8", kind: "phone" });
  expect(joined.status).toBe(200);
  const session = joined.session ?? null;
  const register = await environmentRequest(
    target,
    "/api/push/register",
    {
      ...(await proveDevice(target, phone, "push-register", session)),
      registration: crypto.randomUUID(),
      encryptionKey: Buffer.alloc(32, 7).toString("base64"),
      token: "ExpoPushToken[new-device]",
      platform: "ios",
    },
    session,
  );
  expect(register.status).toBe(200);
  expect(pushRegistrations()).toBe(1);

  // Local daemon logs notice and revoke command.
  await expect.poll(() => companion.output()).toContain("New device connected: Pixel 8");

  const notice = newDeviceNotice(trusted, "Pixel 8");
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await notice.getByRole("button", { name: "Not me, revoke" }).click();
  await expect(notice).toHaveCount(0);

  const after = await environmentRequest(
    target,
    "/api/devices",
    await proveDevice(target, phone, "devices", session).catch(() => ({})),
    session,
  );
  expect(after.status).toBe(401);
  expect(pushRegistrations()).toBe(0);
  // A new grant from the account cannot re-authorize a revoked device.
  const again = await joinAs(phone, { name: "Pixel 8", kind: "phone" });
  expect(again.status).toBe(403);
  expect(again.body).toEqual({ error: "device_revoked" });
});

test("That's me dismisses notice; device list shows name, type, added method, and last active", async () => {
  const tablet = await createDevice();
  expect((await joinAs(tablet, { name: "iPad Air", kind: "tablet" })).status).toBe(200);
  const notice = newDeviceNotice(trusted, "iPad Air");
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(
    trusted.getByLabel("Footer").getByRole("link", { name: /Account and devices/ }),
  ).toHaveAccessibleName(/1 pending device notice/);
  await notice.getByRole("button", { name: "That's me", exact: true }).click();
  await expect(notice).toHaveCount(0);
  await trusted.reload();
  await expect(trusted.getByRole("link", { name: "device-probe" })).toBeVisible();
  await expect(newDeviceNotice(trusted, "iPad Air")).toHaveCount(0);

  await trusted.getByRole("link", { name: /Account and devices/ }).click();
  const list = trusted.getByRole("region", { name: "Devices that can access this computer" });
  const row = list.getByRole("listitem", { name: "iPad Air" });
  await expect(row).toContainText("Tablet");
  await expect(row).toContainText("Account sign-in · ");
  await expect(row).toContainText("just now");
  await expect(row.getByRole("button", { name: "Revoke", exact: true })).toBeVisible();
  await expect(list.getByRole("listitem", { name: "Pixel 8" })).toHaveCount(0);
  // Current browser is labeled "This browser" and cannot revoke itself.
  const self = list.getByRole("listitem").filter({ hasText: "This browser" });
  await expect(self).toContainText("Browser");
  await expect(self.getByRole("button", { name: "Revoke", exact: true })).toHaveCount(0);
  await trusted.getByRole("button", { name: "Close settings" }).click();
});

test("sigo devices lists, confirms, and revokes devices; revoking disconnects browser terminal stream immediately", async ({
  browser,
}) => {
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    const screen = await captureScreen(other);
    await signInAs(other, site.service, owner.sessionToken);
    await other.goto(remoteHref);
    await other.getByRole("link", { name: "device-probe" }).click();
    await expect.poll(screen).toContain("KEYS[]");

    const listed = runDevices(env);
    expect(listed.code, listed.output).toBe(0);
    expect(listed.output).toContain("Devices that can access this computer (3):");
    expect(listed.output).toMatch(/iPad Air\s+tablet\s+Account sign-in · /);
    expect(listed.output).not.toContain("Pixel 8");
    // Ordered by join time: the last browser row is the newly connected one, still unconfirmed.
    const browsers = [...listed.output.matchAll(/^\s*([0-9a-f]{12})\s.*browser.*$/gm)];
    const latest = browsers.at(-1);
    const first = browsers.at(0);
    if (!latest?.[1] || !first?.[1] || browsers.length !== 2) throw new Error(listed.output);
    expect(latest[0]).toContain("New device, unconfirmed");

    const confirmed = runDevices(env, "confirm", first[1]);
    expect(confirmed.code, confirmed.output).toBe(0);
    expect(runDevices(env).output).not.toMatch(new RegExp(`${first[1]}.*New device, unconfirmed`));

    expect(runDevices(env, "revoke", "ffffffff").code).toBe(1);
    const revoked = runDevices(env, "revoke", latest[1].slice(0, 8));
    expect(revoked.code, revoked.output).toBe(0);
    expect(revoked.output).toContain("Revoked");
    await expect(other.locator("canvas")).toHaveCount(0, { timeout: 5_000 });
    await expect(
      other.getByRole("heading", { name: "Could not open this computer" }),
    ).toBeVisible();
    await expect(other.getByText("revoked on this computer")).toBeVisible();
    expect(runDevices(env).output).toContain("Devices that can access this computer (2):");

    // 其他受信设备不受影响。
    await trusted.getByRole("link", { name: "device-probe" }).click();
    // 单画布（ADR-0028）：舞台画布之外，窗格里还有自己的占位画布；看终端画面那块。
    await expect(
      trusted.getByRole("region", { name: "Terminal screen" }).locator("canvas"),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
