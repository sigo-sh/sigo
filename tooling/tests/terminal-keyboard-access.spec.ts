import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { calibratedExitKey } from "./terminal-keyboard-fixture.ts";

test("Web 试按退出键、经窗格菜单返回同一终端，并在刷新后保留校准", async ({ page }) => {
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-keyboard-access-");
  const evidence = evidenceDir("SIGO-229");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "keyboard-probe");
    const probe = core.probe;
    await layoutRpc(core.socketPath, "doc.set", {
      version: 0,
      value: {
        spaces: [
          {
            id: "keyboard-space",
            name: "试按",
            folder: "",
            tabs: [
              {
                id: "keyboard-tab",
                name: "键盘",
                root: { id: "keyboard-pane", type: "block", content: { terminal: "t7" } },
              },
            ],
          },
        ],
      },
    });
    local = await startLocalEnvironment({
      root,
      coreSocket: core.socketPath,
      uncalibratedKeyboard: true,
    });
    await local.signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(local.href);
    const output = page.getByRole("region", { name: "终端画面" });
    const input = page.getByRole("textbox", { name: "终端输入" });
    const menu = page.getByRole("button", { name: "窗格菜单" });
    const calibrate = page.getByRole("button", { name: "校准退出键", exact: true });
    await expect(calibrate).toBeVisible();
    await output.focus();
    await output.press("Enter");
    await expect(output).toBeFocused();
    await output.locator("canvas").click();
    await expect(input).toHaveCount(0);
    expect((await probe()).keys).toBe("");
    await page.screenshot({ path: join(evidence, "access-web-uncalibrated.png") });

    await calibrate.press("Enter");
    const dialog = page.getByRole("dialog", { name: "校准退出快捷键" });
    const capture = dialog.getByRole("region", { name: "试按退出组合" });
    const save = dialog.getByRole("button", { name: "保存退出快捷键" });
    await expect(capture).toBeFocused();
    await capture.dispatchEvent("keydown", {
      key: "F12",
      code: "F12",
      shiftKey: true,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await expect(save).toHaveCount(0);
    await page.screenshot({ path: join(evidence, "access-web-testing.png") });
    await expect(dialog.getByRole("status")).toContainText("未收到组合", { timeout: 12_000 });
    await page.screenshot({ path: join(evidence, "access-web-not-received.png") });
    await capture.press(calibratedExitKey);
    await expect(save).toBeVisible();
    await dialog.getByRole("button", { name: "试按另一个组合" }).press("Enter");
    await expect(capture).toBeFocused();
    await expect(capture).toContainText("Ctrl + Shift + F9");
    await expect(save).toHaveCount(0);
    const alternateExit = "Control+Shift+F9";
    await capture.press(alternateExit);
    await expect(save).toBeVisible();
    await page.screenshot({ path: join(evidence, "access-web-received.png") });
    await save.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(output).toBeFocused();

    const before = await probe();
    await output.press("Enter");
    await expect(input).toBeFocused();
    await page.screenshot({ path: join(evidence, "access-web-input.png") });
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await expect(input).toBeFocused();
    await page.keyboard.type("a");
    await page.keyboard.press(alternateExit);
    await expect(output).toBeFocused();
    await page.screenshot({ path: join(evidence, "access-web-output.png") });
    await page.keyboard.press("Tab");
    await expect(menu).toBeFocused();
    await menu.press("Enter");
    await expect(page.getByRole("menu", { name: "窗格菜单" })).toBeVisible();
    await page.screenshot({ path: join(evidence, "access-web-menu.png") });
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(output).toBeFocused();
    await output.press("Enter");
    await page.keyboard.type("b");
    await expect.poll(async () => (await probe()).keys).toBe("091b6162");
    expect((await probe()).pid).toBe(before.pid);

    // 取消重校准不移除已有退出路径。刷新后继续使用同一终端。
    await page.keyboard.press(alternateExit);
    await page.getByRole("button", { name: "重新校准退出键" }).click();
    await dialog.getByRole("button", { name: "取消，继续查看" }).press("Enter");
    await expect(output).toBeFocused();
    await page.reload();
    await expect(page.getByRole("button", { name: "重新校准退出键" })).toBeVisible();
    await page.screenshot({ path: join(evidence, "access-web-ready.png") });
    await output.press("Enter");
    await page.keyboard.type("c");
    await page.keyboard.press(alternateExit);
    await expect(output).toBeFocused();
    await expect.poll(async () => (await probe()).keys).toBe("091b616263");
    const after = await probe();
    expect(after.pid).toBe(before.pid);
    await test.info().attach("校准与菜单往返的探针读数", {
      body: JSON.stringify({ before, after }, null, 2),
      contentType: "application/json",
    });

    // 未知偏好版本不得静默启用候选。
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((entry) => entry.startsWith("sigo:keyboard:web:"));
      if (!key) throw new Error("缺少经界面保存的退出偏好");
      localStorage.setItem(key, JSON.stringify({ version: 2 }));
    });
    await page.reload();
    await expect(calibrate).toBeVisible();
    await expect(page.getByText("已保存的退出键无法读取。请重新校准后进入输入。")).toBeVisible();
    await expect(input).toHaveCount(0);
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("桌面精确退出键经 Electron 返回同一个真实 PTY @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !process.env.SIGO_TEST_HC,
    "需要 Electron 图形会话及真实隔离 core",
  );
  test.setTimeout(45_000);
  const root = mkdtempSync("/tmp/sigo-desktop-keyboard-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    core = await startCore(join(root, "core"), "desktop-keyboard-probe");
    const probe = core.probe;
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: core.socketPath } });
    const page = await app.firstWindow();
    await page.getByRole("link", { name: "desktop-keyboard-probe", exact: true }).click();
    const output = page.getByRole("region", { name: "终端画面" });
    const input = page.getByRole("textbox", { name: "终端输入" });
    await expect(output).toBeVisible();
    await output.focus();
    await nativeKey(app, "Enter");
    await expect(input).toBeFocused();
    await nativeKey(app, "Tab");
    await nativeKey(app, "Escape");
    await expect(input).toBeFocused();
    await expect.poll(async () => (await probe()).keys).toBe("091b");

    for (const extra of ["control", "alt", "meta"] as const) {
      await nativeKey(app, "Escape", ["shift", extra]);
      await expect(input).toBeFocused();
    }
    await page.keyboard.type("a");
    await expect.poll(async () => (await probe()).keys).toMatch(/61$/);
    const before = await probe();
    await nativeKey(app, "Escape", ["shift"]);
    await expect(output).toBeFocused();
    await nativeKey(app, "Enter");
    await expect(input).toBeFocused();
    await page.keyboard.type("b");
    await expect.poll(async () => (await probe()).keys).toBe(`${before.keys}62`);
    const after = await probe();
    expect(after.pid).toBe(before.pid);
    await test.info().attach("桌面退出前与返回后的探针读数", {
      body: JSON.stringify({ before, after }, null, 2),
      contentType: "application/json",
    });
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
