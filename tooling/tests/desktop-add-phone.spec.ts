import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Locator } from "@playwright/test";
import jsqr from "jsqr";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { addDeviceWithCode, AddDeviceRefused } from "../../contexts/access/src/client.ts";
import { readAddDeviceLink } from "../../contexts/access/src/contract.ts";
import { startAccountSite, type AccountSite } from "./account-fixture.ts";
import { nodePhone } from "./add-device-phone.ts";
import { runDevices } from "./companion-fixture.ts";
import { launchDesktop, signInDesktop } from "./desktop-fixture.ts";
import { createDevice } from "./environment-client.ts";

// Seam 2/3：桌面「添加手机」（DeskAddPhone 画板）。桌面登录后点「添加手机」，测试像手机相机一样
// 解码页面上画出的二维码（jsQR 读像素，不读页面里的链接文本），再用 Node 侧「手机」走 @herdbeat/access/client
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

/** 读二维码 SVG 里的深色模块，按像素放大并加留白后交给 jsQR 解码。 */
async function scan(qr: Locator) {
  const { size, cells } = await qr.evaluate((svg) => {
    const box = svg.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    return {
      size: box[2] ?? 0,
      cells: [...svg.querySelectorAll("rect")].map((rect) => [
        Number(rect.getAttribute("x")),
        Number(rect.getAttribute("y")),
      ]),
    };
  });
  const scale = 4;
  const quiet = 4;
  const width = (size + quiet * 2) * scale;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  for (const [x = 0, y = 0] of cells)
    for (let dy = 0; dy < scale; dy++)
      for (let dx = 0; dx < scale; dx++) {
        const offset = (((y + quiet) * scale + dy) * width + (x + quiet) * scale + dx) * 4;
        pixels[offset] = 0;
        pixels[offset + 1] = 0;
        pixels[offset + 2] = 0;
      }
  // jsqr 是 CommonJS，Node 的默认导入拿到的是 module.exports，函数在其 default 上。
  const decoded = jsqr.default(pixels, width, width);
  if (!decoded) throw new Error("QR code not readable.");
  return decoded.data;
}

test("桌面「添加手机」：扫码一步登录并信任（开着需批准也免核对码），对话框显示已连接，同一张码不能再用", async () => {
  test.skip(process.env.HERDBEAT_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(120_000);
  root = mkdtempSync("/tmp/hbap-");
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  const { service } = site;
  const env = { ...process.env, HOME: root, HERDBEAT_STATE_DIR: join(root, "state") };

  app = await launchDesktop(root, service.origin);
  const window = await app.firstWindow({ timeout: 10_000 });
  await signInDesktop(app, window, service, github);
  await expect(window.getByRole("region", { name: "账号" })).toContainText("Ada Lovelace");
  expect(runDevices(env, "approval", "on").code).toBe(0);

  await window.getByRole("link", { name: "账号与设备" }).click();
  const devices = window.getByRole("region", { name: "能访问这台电脑的设备" });
  await devices.getByRole("button", { name: "添加手机" }).click();
  const dialog = window.getByRole("dialog", { name: "添加手机" });
  await expect(dialog).toContainText("等待手机扫码…");
  await expect(dialog).toContainText("只能用一次");
  await expect(dialog).toContainText("GitHub 账号");
  const link = await scan(dialog.getByRole("img", { name: "添加手机用的二维码" }));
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
  await expect(dialog.getByRole("status")).toHaveText("iPhone 17 Pro 已连接", { timeout: 10_000 });
  const listed = runDevices(env).output;
  expect(listed).toMatch(/iPhone 17 Pro\s+手机\s+扫码添加/);
  expect(listed).not.toContain("等待批准");

  // 同一张码再扫：登录凭据和 ticket 都已用掉。
  const second = nodePhone({
    service,
    webOrigin: service.webOrigin,
    environmentId: code.environmentId,
    device: await createDevice(),
  });
  await expect(addDeviceWithCode(code, second.port, AbortSignal.timeout(30_000))).rejects.toThrow(
    AddDeviceRefused,
  );

  await dialog.getByRole("button", { name: "完成" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(devices.getByRole("listitem", { name: "iPhone 17 Pro" })).toContainText("扫码添加");

  // 再开一次又是新码；关掉后这张码作废（ticket 与登录凭据都不能用）。
  await devices.getByRole("button", { name: "添加手机" }).click();
  const fresh = readAddDeviceLink(
    await scan(dialog.getByRole("img", { name: "添加手机用的二维码" })),
  );
  if (!fresh) throw new Error("Missing fresh code.");
  expect(fresh.ticket).not.toBe(code.ticket);
  await dialog.getByRole("button", { name: "关闭" }).click();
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
