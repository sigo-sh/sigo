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
  return page.getByRole("status").filter({ hasText: `${name} 刚通过你的账号连上这台电脑` });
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
  await trusted.getByRole("button", { name: "确认登录" }).click();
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

test("新设备接入后本机与 Web 都提示；「不是我，撤销」断开它的会话并删除推送登记", async () => {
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

  // 环境本机：守护进程输出提示，并给出撤销命令。
  await expect.poll(() => companion.output()).toContain("新设备已连接：Pixel 8");

  const notice = newDeviceNotice(trusted, "Pixel 8");
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await notice.getByRole("button", { name: "不是我，撤销" }).click();
  await expect(notice).toHaveCount(0);

  const after = await environmentRequest(
    target,
    "/api/devices",
    await proveDevice(target, phone, "devices", session).catch(() => ({})),
    session,
  );
  expect(after.status).toBe(401);
  expect(pushRegistrations()).toBe(0);
  // 账号再签 grant 也不能让被撤销的设备回来。
  const again = await joinAs(phone, { name: "Pixel 8", kind: "phone" });
  expect(again.status).toBe(403);
  expect(again.body).toEqual({ error: "device_revoked" });
});

test("「是我」收起提示；设备列表显示名称、类型、添加方式和最近活跃", async () => {
  const tablet = await createDevice();
  expect((await joinAs(tablet, { name: "iPad Air", kind: "tablet" })).status).toBe(200);
  const notice = newDeviceNotice(trusted, "iPad Air");
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(
    trusted.getByLabel("底栏").getByRole("link", { name: /账号与设备/ }),
  ).toHaveAccessibleName(/1 条设备通知待处理/);
  await notice.getByRole("button", { name: "是我", exact: true }).click();
  await expect(notice).toHaveCount(0);
  await trusted.reload();
  await expect(trusted.getByRole("link", { name: "device-probe" })).toBeVisible();
  await expect(newDeviceNotice(trusted, "iPad Air")).toHaveCount(0);

  await trusted.getByRole("link", { name: /账号与设备/ }).click();
  const list = trusted.getByRole("region", { name: "能访问这台电脑的设备" });
  const row = list.getByRole("listitem", { name: "iPad Air" });
  await expect(row).toContainText("平板");
  await expect(row).toContainText("账号登录 · ");
  await expect(row).toContainText("刚刚");
  await expect(row.getByRole("button", { name: "撤销", exact: true })).toBeVisible();
  await expect(list.getByRole("listitem", { name: "Pixel 8" })).toHaveCount(0);
  // 当前浏览器标为「这个浏览器」，不能撤销自己。
  const self = list.getByRole("listitem").filter({ hasText: "这个浏览器" });
  await expect(self).toContainText("浏览器");
  await expect(self.getByRole("button", { name: "撤销", exact: true })).toHaveCount(0);
  await trusted.getByRole("button", { name: "关闭设置" }).click();
});

test("sigo devices 列出设备、确认与撤销；撤销后浏览器的终端流立即断开", async ({ browser }) => {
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
    expect(listed.output).toContain("能访问这台电脑的设备（3 台）");
    expect(listed.output).toMatch(/iPad Air\s+平板\s+账号登录 · /);
    expect(listed.output).not.toContain("Pixel 8");
    // 按接入先后排列：最后一行浏览器就是刚打开终端的这台，尚未确认。
    const browsers = [...listed.output.matchAll(/^\s*([0-9a-f]{12})\s.*浏览器.*$/gm)];
    const latest = browsers.at(-1);
    const first = browsers.at(0);
    if (!latest?.[1] || !first?.[1] || browsers.length !== 2) throw new Error(listed.output);
    expect(latest[0]).toContain("新设备，待确认");

    const confirmed = runDevices(env, "confirm", first[1]);
    expect(confirmed.code, confirmed.output).toBe(0);
    expect(runDevices(env).output).not.toMatch(new RegExp(`${first[1]}.*新设备，待确认`));

    expect(runDevices(env, "revoke", "ffffffff").code).toBe(1);
    const revoked = runDevices(env, "revoke", latest[1].slice(0, 8));
    expect(revoked.code, revoked.output).toBe(0);
    expect(revoked.output).toContain("已撤销");
    await expect(other.locator("canvas")).toHaveCount(0, { timeout: 5_000 });
    await expect(other.getByRole("heading", { name: "无法打开这台电脑" })).toBeVisible();
    await expect(other.getByText("已在电脑上被撤销")).toBeVisible();
    expect(runDevices(env).output).toContain("能访问这台电脑的设备（2 台）");

    // 其他受信设备不受影响。
    await trusted.getByRole("link", { name: "device-probe" }).click();
    // 单画布（ADR-0028）：舞台画布之外，窗格里还有自己的占位画布；看终端画面那块。
    await expect(trusted.getByRole("region", { name: "终端画面" }).locator("canvas")).toBeVisible();
  } finally {
    await context.close();
  }
});
