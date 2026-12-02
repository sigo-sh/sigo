import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";

import { expect, test, type Page } from "@playwright/test";
import { takeControlSchema } from "@sigo/terminals/contract";

import { installApiProbe, takeControlFromOtherViewer } from "./api-probe.ts";
import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { openTerminalScene, waitForScene } from "./scene-fixture.ts";
import {
  calibratedExitKey,
  preferenceLocks,
  withPreferenceLock,
} from "./terminal-keyboard-fixture.ts";

test("Web 试按退出键、经窗格菜单返回同一终端，并在刷新后保留校准", async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-keyboard-access-");
  const evidence = evidenceDir("SIGO-229");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "keyboard-probe", undefined, {
      sceneMarkers: "one-shot",
    });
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
    // 窗格菜单在卡片标题栏：输出区按 Shift+Enter 直达，Shift+Tab 也能回到它。
    await page.keyboard.press("Shift+Enter");
    await expect(menu).toBeFocused();
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
    await expect(output).toBeFocused();
    await page.keyboard.press(browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
    await expect(menu).toBeFocused();
    if (browserName === "webkit")
      await expect(output).toHaveAccessibleDescription(/导航范围取决于浏览器设置/);
    await menu.press("Enter");
    await expect(page.getByRole("menu", { name: "窗格菜单" })).toBeVisible();
    await page.screenshot({ path: join(evidence, "access-web-menu.png") });
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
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
    await output.press("Enter");
    await expect(input).toBeFocused();
    await page.getByRole("button", { name: "返回输出区" }).click();
    await expect(output).toBeFocused();
    if (process.env.SIGO_TEST_HC) {
      // 回看按钮出现时，输出区往回一个停靠点仍应是标题栏里的窗格菜单。
      await output.hover();
      await page.mouse.wheel(0, -100_000);
      await expect(page.getByRole("button", { name: "回到最新", exact: true })).toBeVisible();
    }
    await page.keyboard.press(browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
    await test.info().attach("从输出区回到窗格菜单后的焦点", {
      body: await page.evaluate(() => document.activeElement?.outerHTML ?? ""),
      contentType: "text/html",
    });
    await expect(menu).toBeFocused();
    await menu.click();
    await expect(page.getByRole("menu", { name: "窗格菜单" })).toBeVisible();
    await page.keyboard.press("Escape");
    expect((await probe()).keys).toBe(after.keys);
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

for (const scenario of ["另一窗口先确认", "原校准区离开"] as const) {
  test(`Web 校准等待保存时，${scenario}后不写入旧确认`, async ({ page }) => {
    const root = mkdtempSync("/tmp/sigo-keyboard-lock-");
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    let local: LocalEnvironment | undefined;
    const other = await page.context().newPage();
    try {
      core = await startCore(join(root, "core"), "keyboard-lock-probe", undefined, {
        extraTerminals: ["keyboard-lock-home"],
      });
      const [homeAddress] = core.extraAddresses;
      if (!homeAddress) throw new Error("缺少工作台首页的隔离终端");
      const homeLayout = await layoutRpc(core.socketPath, "doc.set", {
        version: 0,
        value: {
          spaces: [
            {
              id: "keyboard-lock-home",
              name: "校准验收首页",
              folder: "",
              tabs: [
                {
                  id: "keyboard-lock-home-tab",
                  name: "首页",
                  root: {
                    id: "keyboard-lock-home-pane",
                    type: "block",
                    content: { terminal: homeAddress },
                  },
                },
              ],
            },
          ],
        },
      });
      expect(homeLayout.result).toEqual({ version: 1 });
      local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
      await local.signIn(page);
      await page.goto(local.href);
      const homeTab = page.getByRole("tab", { name: "首页", exact: true });
      await expect(homeTab).toHaveAttribute("aria-selected", "true");
      await waitForScene(page, {
        until: "interactive",
        target: page.getByRole("region", { name: "keyboard-lock-home 终端", exact: true }),
      });
      const home = page.url();
      const terminalUrl = await openTerminalScene(
        page,
        page.getByRole("link", { name: "keyboard-lock-probe", exact: true }),
      );
      await other.goto(terminalUrl);
      await waitForScene(other, { until: "interactive", target: other.locator("body") });
      const key = await page.evaluate(() => {
        const id = Object.keys(localStorage).find((entry) =>
          entry.startsWith("sigo:keyboard:web:"),
        );
        if (!id) throw new Error("缺少校准偏好");
        return id;
      });
      const raw = () => other.evaluate((id) => localStorage.getItem(id), key);
      const before = await raw();
      const calibration = (target: Page) => target.getByRole("dialog", { name: "校准退出快捷键" });
      const save = (target: Page) =>
        calibration(target).getByRole("button", { name: "保存退出快捷键" });

      async function attempt(target: Page, alternate = false) {
        // 场景发布后可能已进入终端输入。回到输出区才能访问重新校准。
        const output = target.getByRole("region", { name: "终端画面" });
        await output.focus();
        await expect(output).toBeFocused();
        await target.getByRole("button", { name: "重新校准退出键" }).click();
        const capture = calibration(target).getByRole("region", { name: "试按退出组合" });
        await capture.press(calibratedExitKey);
        if (alternate) {
          await calibration(target).getByRole("button", { name: "试按另一个组合" }).click();
          await capture.press("Control+Shift+F9");
        }
        await expect(save(target)).toBeVisible();
      }

      if (scenario === "另一窗口先确认") {
        await attempt(page);
        await attempt(other, true);
        await withPreferenceLock(other, key, async () => {
          await save(other).click();
          await expect.poll(() => preferenceLocks(page, key, "pending")).toBe(1);
          await save(page).click();
          await expect.poll(() => preferenceLocks(page, key, "pending")).toBe(2);
          expect(await raw()).toBe(before);
        });
        await expect.poll(() => preferenceLocks(other, key, "held")).toBe(0);
        await expect(calibration(other)).toBeHidden();
        expect(JSON.parse((await raw()) ?? "null")).toMatchObject({ terminalExit: "F9" });
        await expect(calibration(page).getByRole("status")).toContainText("已在另一处修改");
        return;
      }

      await attempt(page, true);
      await withPreferenceLock(other, key, async () => {
        await save(page).click();
        await expect.poll(() => preferenceLocks(other, key, "pending")).toBe(1);
        // 浏览器后退只切换工作台路由，已排队的请求仍在同一文档。
        await page.goBack();
        await expect(page).toHaveURL(home);
        await expect(homeTab).toHaveAttribute("aria-selected", "true");
        await expect(calibration(page)).toBeHidden();
        await expect.poll(() => preferenceLocks(other, key, "pending")).toBe(1);
      });
      await expect.poll(() => preferenceLocks(other, key, "held")).toBe(0);
      expect(await raw()).toBe(before);
    } finally {
      await cleanUp(
        () => other.close(),
        () => local?.dispose(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });
}

test("桌面精确退出键经 Electron 返回同一个真实 PTY @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !process.env.SIGO_TEST_HC,
    "需要 Electron 图形会话及真实隔离 core",
  );
  test.setTimeout(90_000);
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
    expect(after.grid).toEqual(before.grid);
    await test.info().attach("桌面退出前与返回后的探针读数", {
      body: JSON.stringify({ before, after }, null, 2),
      contentType: "application/json",
    });

    const desktop = app;
    const settings = page.getByRole("dialog", { name: "设置", exact: true });
    const exitRow = page
      .getByRole("listitem", { includeHidden: true })
      .filter({ hasText: "返回输出区" });
    const opener = exitRow.getByRole("button", { name: "重新校准退出键" });
    const calibration = page.getByRole("dialog", { name: "校准退出快捷键" });
    const capture = calibration.getByRole("region", { name: "试按退出组合" });
    const save = calibration.getByRole("button", { name: "保存退出快捷键" });
    const f12Bytes = "1b5b32343b367e";

    async function openSettings() {
      await page.getByRole("button", { name: "跳转到终端或 Space" }).click();
      await page
        .getByRole("dialog", { name: "命令面板" })
        .getByRole("button", { name: "快捷键设置" })
        .click();
    }

    async function enterAfterSettings() {
      await settings.getByRole("button", { name: "关闭设置" }).click();
      await output.focus();
      await nativeKey(desktop, "Enter");
      await expect(input).toBeFocused();
    }

    await openSettings();
    await expect(opener).toBeVisible();
    await opener.click();
    await expect(capture).toBeFocused();
    await expect(capture).toContainText("Ctrl + Shift + F12");
    await nativeKey(app, "F12", ["control"]);
    await expect(save).toBeHidden();
    await nativeKey(app, "F12", ["control", "shift"]);
    await expect(save).toBeVisible();
    await expect(exitRow).toContainText("Shift + Escape");
    await calibration.getByRole("button", { name: "取消", exact: true }).click();
    await expect(opener).toBeFocused();
    await enterAfterSettings();
    await nativeKey(app, "F12", ["control", "shift"]);
    await expect(input).toBeFocused();
    const unconfirmed = { ...after, keys: after.keys + f12Bytes };
    await expect.poll(probe).toEqual(unconfirmed);
    await nativeKey(app, "Escape", ["shift"]);
    await expect(output).toBeFocused();

    await openSettings();
    const search = settings.getByRole("searchbox", { name: "搜索动作、按键或作用域" });
    await search.fill("Shift + Escape");
    await opener.click();
    await expect(capture).toBeFocused();
    await nativeKey(app, "F12", ["control", "shift"]);
    await save.click();
    await expect(calibration).toBeHidden();
    await expect(opener).toBeHidden();
    await expect(search).toBeFocused();
    await search.fill("");
    await expect(exitRow).toContainText("Ctrl + Shift + F12");

    const diagnostic = settings.getByRole("region", { name: "快捷键诊断" });
    await diagnostic.getByRole("button", { name: "试按快捷键" }).click();
    const diagnosticArea = diagnostic.getByRole("button", { name: "试按区域" });
    await expect(diagnosticArea).toBeFocused();
    await nativeKey(app, "F12", ["control", "shift"]);
    await expect(diagnostic.getByRole("status")).toContainText("终端：返回输出区");
    await nativeKey(app, "Escape", ["shift"]);
    await expect(diagnostic.getByRole("status")).not.toContainText("返回输出区");
    await diagnostic.getByRole("button", { name: "关闭试按" }).click();
    await expect(diagnostic.getByRole("status")).toBeHidden();
    await expect(exitRow).toContainText("Ctrl + Shift + F12");

    await settings.getByRole("button", { name: "导入配置" }).click();
    const importDialog = page.getByRole("dialog", { name: "导入键盘配置" });
    await importDialog.getByLabel("键盘配置文件").setInputFiles({
      name: "keyboard.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          version: 3,
          host: "desktop",
          platform: "linux",
          autoCopy: false,
          bindings: [
            {
              action: "toggle-sidebar",
              scope: "terminal",
              kind: "terminal",
              triggers: [{ kind: "named", key: "F12", modifiers: ["Control", "Shift"] }],
            },
            { action: "command-palette", scope: "workbench", kind: "disabled" },
          ],
        }),
      ),
    });
    await expect(importDialog.getByText("此组合是本机退出终端输入的路径，已停用。")).toBeVisible();
    await expect(importDialog.getByText(/保留本机退出校准/)).toBeVisible();
    await importDialog.getByRole("button", { name: "应用配置" }).click();
    await expect(importDialog).toBeHidden();
    await expect(exitRow).toContainText("Ctrl + Shift + F12");

    await settings.getByRole("button", { name: "恢复全部默认" }).click();
    const restore = page.getByRole("dialog", { name: "恢复全部默认" });
    await expect(restore).toContainText("Ctrl + Shift + F12");
    await restore.getByRole("button", { name: "确认恢复全部" }).click();
    await expect(restore).toBeHidden();
    await page.reload();
    await expect(exitRow).toContainText("Ctrl + Shift + F12");

    await enterAfterSettings();
    await nativeKey(app, "Escape", ["shift"]);
    await expect(input).toBeFocused();
    const beforeReboundExit = { ...unconfirmed, keys: unconfirmed.keys + "1b5b32373b323b32377e" };
    await expect.poll(probe).toEqual(beforeReboundExit);
    await nativeKey(app, "F12", ["control", "shift"]);
    await expect(output).toBeFocused();
    await nativeKey(app, "Enter");
    await expect(input).toBeFocused();
    await page.keyboard.type("c");
    const rebound = {
      ...beforeReboundExit,
      keys: `${beforeReboundExit.keys}63`,
    };
    await expect.poll(probe).toEqual(rebound);

    await openSettings();
    await opener.click();
    await calibration.getByRole("button", { name: "试按另一个组合" }).click();
    await expect(capture).toContainText("Shift + Escape");
    await expect(capture).toBeFocused();
    await nativeKey(app, "Escape", ["shift"]);
    await save.click();
    await expect(calibration).toBeHidden();
    await expect(exitRow).toContainText("Shift + Escape");
    await enterAfterSettings();
    await nativeKey(app, "F12", ["control", "shift"]);
    await expect(input).toBeFocused();
    await nativeKey(app, "Escape", ["shift"]);
    await expect(output).toBeFocused();
    const reset = { ...rebound, keys: rebound.keys + f12Bytes };
    await expect.poll(probe).toEqual(reset);
    await test.info().attach("桌面换键前、确认后及恢复默认的探针读数", {
      body: JSON.stringify({ unconfirmed, rebound, reset }, null, 2),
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

test("切到另一个标签时，已送达的按键在旧终端收到且只收到一次松开", async ({ page }) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要真实隔离 core 检查按下和松开字节");
  const root = mkdtempSync("/tmp/sigo-keyboard-release-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "release-probe", undefined, {
      mode: "keyboard-events",
      extraTerminals: ["next-probe"],
    });
    const { probe, probeExtra } = core;
    if (!probeExtra) throw new Error("缺少隔离 core 的第二个 PTY 探针");
    const next = core.extraAddresses[0];
    await setKeyboardTabs(core.socketPath, next);
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    const api = await installApiProbe(page);
    const controlRequests = () => api.requests("/api/terminal/control");
    await page.goto(local.href);
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await expect(page.getByRole("textbox", { name: "终端输入" })).toBeFocused();
    await page.keyboard.down("a");
    await expect.poll(async () => (await probe()).keys).toBe("1b5b393775");
    await expect.poll(async () => (await controlRequests()).length).toBeGreaterThan(0);
    const oldStream = takeControlSchema.parse((await controlRequests())[0]?.body).streamId;
    const oldTakes = async () =>
      (await controlRequests()).filter(
        ({ body }) => takeControlSchema.parse(body).streamId === oldStream,
      ).length;
    const beforeTakes = await oldTakes();
    // 等主键仍按住时，用标签的公开点击入口切场景，不先靠指针按下把焦点移出终端。
    const nextTab = page.getByRole("tab", { name: "新终端" });
    await nextTab.dispatchEvent("click");
    await expect(nextTab).toHaveAttribute("aria-selected", "true");
    await expect.poll(async () => (await probe()).keys).toBe("1b5b3937751b5b39373b313a3375");
    await page.keyboard.up("a");
    await expect(output).toBeVisible();
    const oldKeys = (await probe()).keys;
    const newKeys = (await probeExtra(0)).keys;
    const afterTakes = await oldTakes();
    expect({ oldKeys, newKeys, afterTakes }).toEqual({
      oldKeys: "1b5b3937751b5b39373b313a3375",
      newKeys: "",
      afterTakes: beforeTakes,
    });
    await test.info().attach("切换前后的旧通道接管数和两个 PTY 的字节", {
      body: JSON.stringify({ beforeTakes, afterTakes, oldKeys, newKeys }),
      contentType: "application/json",
    });
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("旧标签在接管已回复、active attach 仍在排队时关闭整组输入", async ({ page }) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "用隔离协议夹具卡住原生 Host 的 active attach 回复");
  const root = mkdtempSync("/tmp/sigo-keyboard-delayed-");
  let openGate = () => {};
  const gate = new Promise<void>((resolve) => {
    openGate = resolve;
  });
  let held = false;
  let retired = false;
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "delayed-attach", undefined, {
      mode: "keyboard-events",
      extraTerminals: ["next-probe"],
      delayActiveAttach(address, closed) {
        if (address !== "t7") return;
        held = true;
        void closed.then(() => {
          retired = true;
        });
        return gate;
      },
    });
    const { probe } = core;
    await setKeyboardTabs(core.socketPath, core.extraAddresses[0]);
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    const companionTake = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/terminal/control" && response.status() === 200,
    );
    await page.goto(local.href);
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await expect(page.getByRole("textbox", { name: "终端输入" })).toBeFocused();
    await page.keyboard.down("a");
    await (await companionTake).finished();
    await expect.poll(() => held).toBe(true);
    expect((await probe()).keys).toBe("");
    const nextTab = page.getByRole("tab", { name: "新终端" });
    await nextTab.dispatchEvent("click");
    await expect(nextTab).toHaveAttribute("aria-selected", "true");
    await page.keyboard.up("a");
    openGate();
    await expect
      .poll(async () => ({ retired, keys: (await probe()).keys }))
      .toEqual({
        retired: true,
        keys: "",
      });
  } finally {
    openGate();
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("DOM 仍聚焦时别处取得输入权，旧按键连发不重新接管", async ({ page }) => {
  test.skip(!process.env.SIGO_TEST_HC, "用两个独立观察流和真实隔离 PTY 核对代次");
  const api = await installApiProbe(page);
  await withKeyboardPane(
    page,
    async (probe) => {
      const input = page.getByRole("textbox", { name: "终端输入" });
      const takes = () => api.requests("/api/terminal/control");
      await page.keyboard.down("a");
      await expect.poll(async () => (await probe()).keys).toBe("1b5b393775");
      expect(await takeControlFromOtherViewer(page, "t7")).toBe(200);
      const lost = page.locator('[data-slot="pane-takeover"]');
      await expect(lost).toBeVisible();
      await expect(input).toBeFocused();
      const before = (await takes()).length;
      await page.keyboard.down("a");
      await page.keyboard.up("a");
      await expect(lost).toBeVisible();
      expect((await takes()).length).toBe(before);
      await page.keyboard.press("b");
      await expect
        .poll(async () => (await probe()).keys)
        .toBe("1b5b3937751b5b3938751b5b39383b313a3375");
    },
    "keyboard-events",
  );
});

test("混合 Host 端口版本显示失败且保持 PTY 无输入", async ({ page }) => {
  const root = mkdtempSync("/tmp/sigo-keyboard-version-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "screen-version", undefined, {
      extraTerminals: ["next-probe"],
    });
    const { probe } = core;
    await setKeyboardTabs(core.socketPath, core.extraAddresses[0]);
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const owner = await local.owner();
    const oldOpen = await owner("/api/terminal/screen", { channel: crypto.randomUUID() });
    expect(oldOpen.status).toBe(426);
    expect(await oldOpen.json()).toEqual({ error: "terminal_host_protocol_mismatch" });

    // 保留旧 Companion 的二进制记录和 HTTP 200 行为，以实际浏览器 Worker 读取。
    const oldHello = Buffer.from(
      JSON.stringify({
        kind: "hello",
        protocol: 1,
        host: {
          version: "0.1.0",
          ghostty: {
            version: "1",
            commit: "c".repeat(40),
            libVersion: "1",
            optimize: "ReleaseFast",
          },
        },
      }),
    );
    // 远端记录是 u32 LE 长度、类型 0、JSON。
    const header = Buffer.alloc(5);
    header.writeUInt32LE(oldHello.length + 1);
    const versions: unknown[] = [];
    await page.context().route("**/api/terminal/screen", async (route) => {
      versions.push(route.request().postDataJSON()?.protocol);
      await route.fulfill({
        status: 200,
        contentType: "application/octet-stream",
        body: deflateRawSync(Buffer.concat([header, oldHello])),
      });
    });
    const api = await installApiProbe(page);
    await local.signIn(page);
    await page.goto(local.href);
    await expect(
      page.getByText("终端 Host 协议版本不匹配。请刷新工作台或更新 Companion。"),
    ).toBeVisible();
    expect(versions).toEqual([2]);
    await expect(page.getByRole("textbox", { name: "终端输入" })).toHaveCount(0);
    expect(await api.requests("/api/terminal/control")).toEqual([]);
    expect((await probe()).keys).toBe("");
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

async function setKeyboardTabs(socketPath: string, next: string | undefined) {
  if (!next) throw new Error("缺少切换目标的测试终端");
  return layoutRpc(socketPath, "doc.set", {
    version: 0,
    value: {
      spaces: [
        {
          id: "key-space",
          name: "松键",
          folder: "",
          tabs: [
            ["旧终端", "t7"],
            ["新终端", next],
          ].map(([name, terminal], index) => ({
            id: `key-tab-${index}`,
            name,
            root: {
              id: `key-pane-${index}`,
              type: "block",
              content: { terminal },
            },
          })),
        },
      ],
    },
  });
}

test.describe("以 Linux Chromium 客户端验证页面路由", () => {
  test.use({
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
  });

  test("地址栏与标签键放行而不写 PTY，Ctrl+Shift+E 仍向下拆分", async ({ page }) => {
    await withKeyboardPane(page, async (probe) => {
      const input = page.getByRole("textbox", { name: "终端输入" });
      const delivered = await input.evaluate((element) => {
        const combos = [
          { key: "F4", code: "F4", ctrlKey: true },
          { key: "e", code: "KeyE", ctrlKey: true },
          { key: "d", code: "KeyD", altKey: true },
          { key: "F6", code: "F6" },
          { key: "F5", code: "F5", ctrlKey: true },
        ];
        return combos.map((combo) =>
          element.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...combo }),
          ),
        );
      });
      await page.keyboard.type("a");
      await expect.poll(async () => (await probe()).keys).toMatch(/61$/);
      expect({ delivered, keys: (await probe()).keys }).toEqual({
        delivered: [true, true, true, true, true],
        keys: "61",
      });
      await page.keyboard.press("Control+Shift+e");
      await expect(page.getByRole("dialog", { name: "新建终端" })).toHaveCount(0);
      const outputs = page.getByRole("region", { name: "终端画面" });
      await expect(outputs).toHaveCount(2);
      await expect(outputs.last()).toHaveAttribute("data-terminal-input-active", "true");
    });
  });

  test("输入后端正在组字时，缺少 DOM 组字标记的键不能拆分或退出", async ({ page }) => {
    await withKeyboardPane(page, async (probe) => {
      const input = page.getByRole("textbox", { name: "终端输入" });
      const delivered = await input.evaluate((element) => {
        element.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        return [
          { key: "E", code: "KeyE" },
          { key: "F12", code: "F12" },
        ].map((combo) =>
          element.dispatchEvent(
            new KeyboardEvent("keydown", {
              ...combo,
              ctrlKey: true,
              shiftKey: true,
              isComposing: false,
              keyCode: 0,
              bubbles: true,
              cancelable: true,
            }),
          ),
        );
      });
      expect(delivered).toEqual([true, true]);
      await expect(input).toBeFocused();
      const outputs = page.getByRole("region", { name: "终端画面" });
      await expect(outputs).toHaveCount(1);
      await input.dispatchEvent("compositionend", { data: "", bubbles: true });
      await page.keyboard.press(calibratedExitKey);
      const output = outputs.first();
      await expect(output).toBeFocused();
      expect((await probe()).keys).toBe("");
      await output.press("Enter");
      await page.keyboard.press("Control+Shift+e");
      await expect(outputs).toHaveCount(2);
      await expect(outputs.last()).toHaveAttribute("data-terminal-input-active", "true");
    });
  });
});

async function withKeyboardPane(
  page: Page,
  verify: (probe: Awaited<ReturnType<typeof startCore>>["probe"]) => Promise<void>,
  mode?: "keyboard-events",
) {
  const root = mkdtempSync("/tmp/sigo-keyboard-browser-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "web-host-probe", undefined, mode ? { mode } : {});
    const probe = core.probe;
    await layoutRpc(core.socketPath, "doc.set", {
      version: 0,
      value: {
        spaces: [
          {
            id: "host-space",
            name: "宿主",
            folder: "",
            tabs: [
              {
                id: "host-tab",
                name: "宿主",
                root: { id: "host-pane", type: "block", content: { terminal: "t7" } },
              },
            ],
          },
        ],
      },
    });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await page.goto(local.href);
    await page.getByRole("region", { name: "终端画面" }).press("Enter");
    const input = page.getByRole("textbox", { name: "终端输入" });
    await expect(input).toBeFocused();
    await verify(probe);
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
}
