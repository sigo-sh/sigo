import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { addDeviceWithCode, AddDeviceRefused } from "../../contexts/access/src/client.ts";
import { readAddDeviceLink } from "../../contexts/access/src/contract.ts";
import { startAccountSite, type AccountSite } from "./account-fixture.ts";
import { nodePhone } from "./add-device-phone.ts";
import { runDevices } from "./companion-fixture.ts";
import { launchDesktop, signInDesktop } from "./desktop-fixture.ts";
import { createDevice } from "./environment-client.ts";
import { scanQrCode as scan } from "./qr-scan.ts";

// Seam 2/3：桌面「添加手机」（DeskAddPhone 画板）。桌面登录后点「添加手机」，测试像手机相机一样
// 解码页面上画出的二维码（jsQR 读像素，不读页面里的链接文本），再用 Node 侧「手机」走 @sigo/access/client
// 的真实流程。对话框随之显示「已连接」；开着「新设备需批准」也不用核对码；同一张码第二次扫被拒。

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

test("desktop Add phone: scanning QR signs in and trusts in one step (bypassing approval code), shows connected, and prevents reuse @desktop", async () => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(120_000);
  root = mkdtempSync("/tmp/hbap-");
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  const { service } = site;
  const env = { ...process.env, HOME: root, SIGO_STATE_DIR: join(root, "state") };

  app = await launchDesktop(root, service.origin);
  const window = await app.firstWindow({ timeout: 10_000 });
  await signInDesktop(app, window, service, github);
  await expect(window.getByRole("region", { name: "Account" })).toContainText("Ada Lovelace");
  expect(runDevices(env, "approval", "on").code).toBe(0);

  const devices = window.getByRole("region", { name: "Devices that can access this computer" });
  await devices.getByRole("button", { name: "Add phone" }).click();
  const dialog = window.getByRole("dialog", { name: "Add phone" });
  await expect(dialog).toContainText("Waiting for phone scan…");
  await expect(dialog).toContainText("single use");
  await expect(dialog).toContainText("GitHub account");
  const link = await scan(dialog.getByRole("img", { name: "QR code for adding a phone" }));
  const code = readAddDeviceLink(link);
  if (!code) throw new Error(`Not an add-device link: ${link}`);
  expect(code.service).toBe(service.origin.origin);
  expect(code.account).toBe("Ada Lovelace");
  expect(code.provider).toBe("github");

  const phone = await createDevice();
  await addDeviceWithCode(
    code,
    nodePhone({
      service,
      webOrigin: service.webOrigin,
      environmentId: code.environmentId,
      device: phone,
    }).port,
    AbortSignal.timeout(30_000),
  );
  await expect(dialog.getByRole("status")).toHaveText("iPhone 17 Pro connected", {
    timeout: 10_000,
  });
  const listed = runDevices(env).output;
  expect(listed).toMatch(/iPhone 17 Pro\s+phone\s+QR code added/);
  expect(listed).not.toContain("Waiting for approval");

  // Reusing the same code fails.
  const second = nodePhone({
    service,
    webOrigin: service.webOrigin,
    environmentId: code.environmentId,
    device: await createDevice(),
  });
  await expect(addDeviceWithCode(code, second.port, AbortSignal.timeout(30_000))).rejects.toThrow(
    AddDeviceRefused,
  );

  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(devices.getByRole("listitem", { name: "iPhone 17 Pro" })).toContainText(
    "QR code added",
  );

  // Reopening generates a fresh code; closing invalidates it.
  await devices.getByRole("button", { name: "Add phone" }).click();
  const fresh = readAddDeviceLink(
    await scan(dialog.getByRole("img", { name: "QR code for adding a phone" })),
  );
  if (!fresh) throw new Error("Missing fresh code.");
  expect(fresh.ticket).not.toBe(code.ticket);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  const late = nodePhone({
    service,
    webOrigin: service.webOrigin,
    environmentId: fresh.environmentId,
    device: await createDevice(),
  });
  await expect
    .poll(async () => {
      try {
        await addDeviceWithCode(fresh, late.port, AbortSignal.timeout(30_000));
        return "accepted";
      } catch (error) {
        return error instanceof AddDeviceRefused ? error.reason : String(error);
      }
    })
    .toBe("login_rejected");
});
