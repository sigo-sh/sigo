import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { addDeviceWithCode, AddDeviceRefused } from "../../contexts/access/src/client.ts";
import { readAddDeviceLink } from "../../contexts/access/src/contract.ts";
import { routeGitHub, startAccountSite } from "./account-fixture.ts";
import { nodePhone } from "./add-device-phone.ts";
import { runCompanion, runDevices, skipLocalOnboarding } from "./companion-fixture.ts";
import { cleanUp, startCore } from "./core-fixture.ts";
import {
  createDevice,
  environmentRequest,
  proveGrant,
  verificationCode,
  type EnvironmentTarget,
  type TestDevice,
} from "./environment-client.ts";
import { scanQrCode } from "./qr-scan.ts";

// SIGO-166：本机浏览器（`sigo start` 的本机工作台页面）以本机主人身份管理这台电脑的设备。页面登录账号、
// 在页面里把这台电脑挂到账号后：「添加手机」出二维码，Node 侧「手机」扫码后登录并受信；「新设备需批准」开关、
// 批准（核对码）、撤销、解除撤销都经 Companion 的 `/api/access/*`，结果用环境本机的 `sigo devices` 独立核对。
// 账号服务与中继是本地 Worker，GitHub 由替身扮演。

test.setTimeout(180_000);

function companionEnv(root: string, socket: string) {
  // 首次启动引导由 local-environment.spec 验；这里直接进工作台。
  skipLocalOnboarding(join(root, "state"));
  return {
    PATH: process.env.PATH,
    HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    HC_SOCKET: socket,
    SIGO_PORT: "0",
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  } satisfies NodeJS.ProcessEnv;
}

async function printedUrl(companion: ReturnType<typeof runCompanion>) {
  const origin = await companion.origin;
  let url: URL | undefined;
  await expect
    .poll(() => {
      const match = new RegExp(`^(${origin}/\\?token=\\S+)$`, "m").exec(companion.output());
      url = match?.[1] ? new URL(match[1]) : undefined;
      return url;
    })
    .toBeDefined();
  return url!;
}

function pageBearer(page: Page, service: URL) {
  return page.evaluate((key) => localStorage.getItem(key), `sigo-account:${service.origin}`);
}

test("本机浏览器管理设备：添加手机扫码受信、开关需批准、核对码批准、撤销与解除撤销，与 sigo devices 一致", async ({
  page,
}) => {
  const root = mkdtempSync("/tmp/hb-ld-");
  const github = fakeGitHub();
  const site = await startAccountSite({ github });
  const { service } = site;
  const core = await startCore(join(root, "core"), "local-probe");
  const env = companionEnv(root, core.socketPath);
  const companion = runCompanion(env);
  try {
    // 1. 打开本机页面，在「账号与设备」登录，再在页面里把这台电脑挂到账号。
    const url = await printedUrl(companion);
    url.searchParams.set("service", service.origin.origin);
    await page.goto(url.href);
    await expect(page.getByRole("navigation", { name: "Inbox 与 Spaces" })).toBeVisible({
      timeout: 20_000,
    });
    const localId = /^\/computers\/([^/]+)$/.exec(new URL(page.url()).pathname)?.[1];
    if (!localId) throw new Error("没有打开本机工作台。");
    await routeGitHub(page, github);
    await page.getByRole("link", { name: /账号与设备/ }).click();
    await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
    await expect(page.getByRole("heading", { name: "账号与设备" })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole("button", { name: "把这台电脑挂到账号" }).click();
    await page.getByRole("button", { name: "确认挂到账号" }).click();
    await expect(page.getByText("这台电脑已挂到这个账号")).toBeVisible({ timeout: 20_000 });

    const devices = page.getByRole("region", { name: "能访问这台电脑的设备" });
    const toggle = devices.getByRole("switch", { name: "新设备需批准" });
    await expect(toggle).toHaveAttribute("aria-checked", "false");

    // 2. 添加手机：扫码一步登录并受信（开着需批准也免核对码），同一张码不能再用。
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(runDevices(env).output).toContain("新设备需批准：开启");
    await devices.getByRole("button", { name: "添加手机" }).click({ timeout: 20_000 });
    const dialog = page.getByRole("dialog", { name: "添加手机" });
    await expect(dialog).toContainText("等待手机扫码…");
    await expect(dialog).toContainText("Ada Lovelace");
    const code = readAddDeviceLink(
      await scanQrCode(dialog.getByRole("img", { name: "添加手机用的二维码" })),
    );
    if (!code) throw new Error("二维码不是添加设备链接。");
    expect(code.service).toBe(service.origin.origin);
    expect(code.environmentId).toBe(localId);
    expect(code.account).toBe("Ada Lovelace");
    const phone = (device: TestDevice) =>
      nodePhone({
        service,
        webOrigin: service.webOrigin,
        environmentId: code.environmentId,
        device,
      }).port;
    await addDeviceWithCode(code, phone(await createDevice()), AbortSignal.timeout(30_000));
    await expect(dialog.getByRole("status")).toHaveText("iPhone 17 Pro 已连接", {
      timeout: 10_000,
    });
    const listed = runDevices(env).output;
    expect(listed).toMatch(/iPhone 17 Pro\s+手机\s+扫码添加/);
    expect(listed).not.toContain("等待批准");
    await expect(
      addDeviceWithCode(code, phone(await createDevice()), AbortSignal.timeout(30_000)),
    ).rejects.toThrow(AddDeviceRefused);
    await dialog.getByRole("button", { name: "完成" }).click();
    await expect(devices.getByRole("listitem", { name: "iPhone 17 Pro" })).toContainText(
      "扫码添加",
    );

    // 3. 批准：账号代签的新设备进入待批准，页面上的核对码与设备一侧独立算出的一致。
    const bearer = await pageBearer(page, service.origin);
    const [environment] = (
      (await (
        await service.fetch("/v1/account/environments", {
          headers: { Authorization: `Bearer ${bearer}` },
        })
      ).json()) as { environments: { id: string; publicKey: string }[] }
    ).environments;
    if (environment?.id !== localId) throw new Error("账号里没有这台电脑。");
    const accountToken = (
      (await (
        await service.fetch("/api/auth/token", { headers: { Authorization: `Bearer ${bearer}` } })
      ).json()) as { token: string }
    ).token;
    const target: EnvironmentTarget = {
      service: service.origin,
      webOrigin: service.webOrigin,
      environmentId: localId,
      pin: environment.publicKey,
      accountToken,
    };
    const ipad = await createDevice();
    const grant = (
      (await (
        await service.fetch(`/v1/account/environments/${localId}/grant`, {
          method: "POST",
          headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
          body: JSON.stringify({ key: ipad.key }),
        })
      ).json()) as { grant: string }
    ).grant;
    const proof = await proveGrant(target, ipad);
    const asked = await environmentRequest(target, "/api/grant", {
      ...proof,
      grant,
      device: { name: "iPad Air", kind: "tablet" },
    });
    expect(asked.status).toBe(202);
    const expected = await verificationCode(target.pin, ipad.key, proof.challenge, proof.nonce);
    const request = devices.getByRole("status").filter({ hasText: "iPad Air 请求访问" });
    await expect(request).toBeVisible({ timeout: 10_000 });
    await expect(request).toContainText(expected);
    await request.getByRole("button", { name: "批准", exact: true }).click();
    await expect(request).toHaveCount(0);
    expect(
      (await environmentRequest(target, "/api/approval", {}, asked.session ?? null)).body,
    ).toEqual({ state: "approved" });
    await expect(devices.getByRole("listitem", { name: "iPad Air" })).toBeVisible();

    // 4. 撤销：设备从列表消失、会话立即失效，`sigo devices` 记为已撤销；解除撤销后撤销表清空。
    const ipadRow = devices.getByRole("listitem", { name: "iPad Air" });
    await ipadRow.getByRole("button", { name: "撤销", exact: true }).click();
    await expect(ipadRow).toHaveCount(0);
    expect(
      (
        await environmentRequest(
          target,
          "/api/challenge",
          { purpose: "devices" },
          asked.session ?? null,
        )
      ).status,
    ).toBe(401);
    expect(runDevices(env).output).toMatch(/已撤销或拒绝（1 台）/);
    const revoked = devices.getByRole("region", { name: "已撤销或拒绝的设备" });
    await revoked.getByRole("button", { name: "解除撤销" }).click();
    await expect(revoked).toHaveCount(0);
    expect(runDevices(env).output).not.toContain("已撤销或拒绝");

    // 5. 关掉开关同样只写本地。
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(runDevices(env).output).toContain("新设备需批准：关闭");
  } finally {
    await cleanUp(
      () => companion.stop(),
      () => core.stop(),
      () => site.dispose(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
