import { mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runDevices } from "./companion-fixture.ts";
import { launchDesktop, signInDesktop } from "./desktop-fixture.ts";
import {
  createDevice,
  environmentRequest,
  proveGrant,
  verificationCode,
  type EnvironmentTarget,
  type TestDevice,
} from "./environment-client.ts";

// Seam 2/3：桌面「账号与设备」页（DeskDevices 画板）。桌面 App 登录后托管的 Companion 接入本地 Worker 中继；
// 新设备由测试直接经中继隧道请账号代签 grant 接入。页面上的「是我」、撤销、批准、拒绝与开关都经主进程交给
// 本机 Companion 执行；开关只写环境本地（用环境本机 CLI 独立核对），之后的 grant 行为随之改变。

let site: AccountSite | undefined;
let root: string | undefined;
let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
  app = undefined;
  site = undefined;
  root = undefined;
});

/** Web 登录同一 GitHub 账号，取出它的 Bearer（Web 存在 localStorage）。 */
async function webSession(page: Page, github: ReturnType<typeof fakeGitHub>, entry: string) {
  await routeGitHub(page, github);
  await page.goto(entry);
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page.getByRole("listitem", { name: hostname() })).toContainText("Online", {
    timeout: 20_000,
  });
  return page.evaluate(() => {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith("sigo-account:")) return localStorage.getItem(key) ?? "";
    }
    return "";
  });
}

test("desktop Account and devices: account and computers, new device notice, approval with verification code, revoke, local-only toggle, sign out @desktop", async ({
  page,
}) => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(120_000);
  root = mkdtempSync("/tmp/hbdv-");
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  const { service } = site;
  const env = { ...process.env, HOME: root, SIGO_STATE_DIR: join(root, "state") };

  app = await launchDesktop(root, service.origin);
  const window = await app.firstWindow({ timeout: 10_000 });
  await signInDesktop(app, window, service, github);
  await expect(window.getByRole("region", { name: "Account" })).toContainText("Ada Lovelace");

  // 设备经中继接入要用账号 Bearer 申请 grant；同一账号在 Web 登录后取得。
  const bearer = await webSession(page, github, site.entry);
  const environments = (await (
    await service.fetch("/v1/account/environments", {
      headers: { Authorization: `Bearer ${bearer}` },
    })
  ).json()) as { quota: number; environments: { id: string; publicKey: string }[] };
  const [environment] = environments.environments;
  if (!environment) throw new Error("Missing environment.");
  const accountToken = (
    (await (
      await service.fetch("/api/auth/token", { headers: { Authorization: `Bearer ${bearer}` } })
    ).json()) as { token: string }
  ).token;
  const target: EnvironmentTarget = {
    service: service.origin,
    webOrigin: service.webOrigin,
    environmentId: environment.id,
    pin: environment.publicKey,
    accountToken,
  };
  async function requestAccess(device: TestDevice, label: { name: string; kind: string }) {
    const response = await service.fetch(`/v1/account/environments/${target.environmentId}/grant`, {
      method: "POST",
      headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ key: device.key }),
    });
    expect(response.status).toBe(200);
    const { grant } = (await response.json()) as { grant: string };
    const proof = await proveGrant(target, device);
    const reply = await environmentRequest(target, "/api/grant", {
      ...proof,
      grant,
      device: label,
    });
    return { reply, challenge: proof.challenge, nonce: proof.nonce };
  }

  // Account and devices page.
  await expect(window.getByRole("heading", { name: "My computers" })).toBeVisible();
  const account = window.getByRole("region", { name: "Account" });
  await expect(account).toContainText("Ada Lovelace");
  await expect(account).toContainText("GitHub sign-in");
  await expect(account).toContainText("end-to-end encrypted");
  const computers = window.getByRole("region", { name: "My computers" });
  await expect(computers).toContainText(
    `1 / ${environments.quota} computers · phones and browsers don't use up a slot`,
  );
  const self = computers.getByRole("listitem", { name: hostname() });
  await expect(self).toContainText("This computer");
  await expect(self).toContainText("Online", { timeout: 20_000 });

  // Default trust: new device triggers notice; "That's me" dismisses it.
  const pixel = await createDevice();
  expect((await requestAccess(pixel, { name: "Pixel 8", kind: "phone" })).reply.status).toBe(200);
  const devices = window.getByRole("region", { name: "Devices that can access this computer" });
  const notice = devices
    .getByRole("status")
    .filter({ hasText: "Pixel 8 just connected to this computer through your account." });
  await expect(notice).toBeVisible({ timeout: 10_000 });
  await notice.getByRole("button", { name: "That's me", exact: true }).click();
  await expect(notice).toHaveCount(0);
  await expect(devices.getByRole("listitem", { name: "Pixel 8" })).toContainText("Account sign-in");
  expect(runDevices(env).output).not.toContain("New device, unconfirmed");

  // Toggle writes locally only.
  const toggle = devices.getByRole("switch", { name: "New-device approval" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(runDevices(env).output).toContain("New-device approval: on");

  // Approve request matching verification code.
  const ipad = await createDevice();
  const asked = await requestAccess(ipad, { name: "iPad Air", kind: "tablet" });
  expect(asked.reply.status).toBe(202);
  const code = await verificationCode(target.pin, ipad.key, asked.challenge, asked.nonce);
  // Pending device notice shows badge on workbench footer avatar.
  await window.getByRole("button", { name: "Close settings" }).click();
  const avatar = window.getByLabel("Footer").getByRole("link", { name: /Account and devices/ });
  await expect(avatar).toHaveAccessibleName(/1 pending device notice/);
  await avatar.click();
  const request = devices.getByRole("status").filter({ hasText: "iPad Air requests access" });
  await expect(request).toBeVisible({ timeout: 10_000 });
  await expect(request).toContainText(code);
  await expect(request).toContainText("expires in");
  await request.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(request).toHaveCount(0);
  const session = asked.reply.session ?? null;
  expect((await environmentRequest(target, "/api/approval", {}, session)).body).toEqual({
    state: "approved",
  });
  await expect(devices.getByRole("listitem", { name: "iPad Air" })).toBeVisible();

  // Deny request.
  const intruder = await createDevice();
  const denied = await requestAccess(intruder, { name: "Intruder", kind: "computer" });
  expect(denied.reply.status).toBe(202);
  const intrusion = devices.getByRole("status").filter({ hasText: "Intruder requests access" });
  await intrusion.getByRole("button", { name: "Deny", exact: true }).click();
  await expect(intrusion).toHaveCount(0);
  expect(
    (await environmentRequest(target, "/api/approval", {}, denied.reply.session ?? null)).body,
  ).toEqual({ state: "denied" });

  // Revoke device.
  const ipadRow = devices.getByRole("listitem", { name: "iPad Air" });
  await ipadRow.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(ipadRow).toHaveCount(0);
  expect(
    (await environmentRequest(target, "/api/challenge", { purpose: "devices" }, session)).status,
  ).toBe(401);
  expect(runDevices(env).output).not.toContain("iPad Air");

  // Toggle off writes locally.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(runDevices(env).output).toContain("New-device approval: off");

  // Sign out returns account section to sign-in while keeping local devices manageable.
  await account.getByRole("button", { name: "Sign out" }).click();
  await expect(account.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
  await expect(computers).toHaveCount(0);
  await expect(devices.getByRole("listitem", { name: "Pixel 8" })).toBeVisible();

  await window.getByRole("button", { name: "Close settings" }).click();
  await expect(window.getByRole("link", { name: "Account and devices" })).toBeVisible();
});
