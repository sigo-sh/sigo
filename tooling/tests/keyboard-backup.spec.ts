// 验证当前设备整份配置在公开设置入口的下载、取消、拒绝、替换、刷新和重启。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { createTestAccount } from "../../apps/relay/test/accounts.ts";
import { signInAs, startAccountSite } from "./account-fixture.ts";
import { cleanUp, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import { startLocalEnvironment } from "./local-environment.ts";
import { calibratedExitKey, seedTerminalKeyboardCalibration } from "./terminal-keyboard-fixture.ts";

const sidebarBinding = {
  action: "toggle-sidebar",
  kind: "bind",
  scope: "terminal",
  trigger: { kind: "physical", code: "KeyY", modifiers: ["Control", "Shift"] },
};
const bareBinding = {
  ...sidebarBinding,
  trigger: { kind: "character", key: "a", modifiers: [] },
  allowProgramInput: true,
};

function configKey(page: Page, host: "web" | "desktop") {
  return page.evaluate((host) => {
    const ua = navigator.userAgent;
    const platform = /Macintosh/.test(ua)
      ? "macos"
      : /Windows/.test(ua)
        ? "windows"
        : /Linux/.test(ua)
          ? "linux"
          : "other";
    return { platform, key: `sigo:keyboard:${host}:${platform}` };
  }, host);
}

function rawPreferences(page: Page, key: string) {
  return page.evaluate((key) => localStorage.getItem(key), key);
}

function settings(page: Page) {
  return page.getByRole("dialog", { name: "设置", exact: true });
}

async function openImport(page: Page) {
  const opener = settings(page).getByRole("button", { name: "导入配置" });
  await opener.press("Enter");
  const dialog = page.getByRole("dialog", { name: "导入键盘配置" });
  await expect(dialog).toBeVisible();
  return { opener, dialog, apply: dialog.getByRole("button", { name: "应用配置" }) };
}

async function chooseBackup(page: Page, value: unknown) {
  await page.getByLabel("键盘配置文件").setInputFiles({
    name: "sigo-keyboard.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(value)),
  });
}

async function withPreferenceLock(page: Page, key: string, operation: () => Promise<void>) {
  const releaseEvent = "sigo-test-release-keyboard-lock";
  await page.evaluate(
    ({ key, releaseEvent }) =>
      new Promise<void>((acquired, reject) => {
        void navigator.locks
          .request(
            key,
            () =>
              new Promise<void>((release) => {
                window.addEventListener(releaseEvent, () => release(), { once: true });
                acquired();
              }),
          )
          .catch(reject);
      }),
    { key, releaseEvent },
  );
  try {
    await operation();
  } finally {
    await page.evaluate((event) => window.dispatchEvent(new Event(event)), releaseEvent);
  }
}

function preferenceLocks(page: Page, key: string, state: "held" | "pending") {
  return page.evaluate(
    async ({ key, state }) =>
      (await navigator.locks.query())[state]?.filter(({ name }) => name === key).length,
    { key, state },
  );
}

function evidencePath(testInfo: TestInfo, filename: string) {
  const path = process.env.SIGO_EVIDENCE_DIR
    ? join(process.env.SIGO_EVIDENCE_DIR, filename)
    : testInfo.outputPath(filename);
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

test("Web 下载备份、取消和拒绝零变更，解决冲突后整份应用并在刷新后生效", async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要真实隔离 core");
  test.setTimeout(75_000);
  const root = mkdtempSync("/tmp/sigo-backup-web-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  let second: Page | undefined;
  try {
    core = await startCore(join(root, "core"), "backup-web-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await seedTerminalKeyboardCalibration(page, local.origin);
    await page.addInitScript({
      path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    });
    await page.goto(new URL("?settings=keyboard", local.href).href);
    const { platform, key } = await configKey(page, "web");
    const original = await rawPreferences(page, key);

    const downloaded = page.waitForEvent("download");
    await settings(page).getByRole("button", { name: "导出配置" }).press("Enter");
    const file = await (await downloaded).path();
    const backup = {
      version: 3,
      platform,
      host: "web",
      autoCopy: false,
      bindings: [],
      ...(platform === "macos" && { optionMode: "native" }),
    };
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(backup);
    writeFileSync(evidencePath(testInfo, `web-${browserName}-export.json`), readFileSync(file));

    const changed = {
      ...backup,
      autoCopy: true,
      bindings: [
        sidebarBinding,
        { ...sidebarBinding, action: "terminal-search" },
        { action: "future-action", kind: "disabled", scope: "terminal" },
      ],
    };
    const { opener, dialog, apply } = await openImport(page);
    await chooseBackup(page, changed);
    await expect(dialog.getByText("未知动作，已停用。")).toBeVisible();
    await expect(dialog.getByText("冲突动作 搜索终端")).toBeVisible();
    await expect(apply).toBeDisabled();
    await snapshotPreview(page, dialog, testInfo, browserName);
    await dialog.getByRole("button", { name: "取消" }).press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    expect(await rawPreferences(page, key)).toBe(original);

    await openImport(page);
    await chooseBackup(page, { ...changed, version: 87 });
    await expect(dialog.getByRole("alert")).toContainText("版本不受支持");
    await expect(apply).toBeDisabled();
    expect(await rawPreferences(page, key)).toBe(original);

    await chooseBackup(page, {
      ...backup,
      bindings: [bareBinding],
    });
    await expect(
      dialog.getByRole("checkbox", { name: "确认收起侧栏可覆盖程序输入" }),
    ).not.toBeChecked();
    await expect(apply).toBeDisabled();

    second = await page.context().newPage();
    await second.goto(page.url());
    const secondAutoCopy = second.getByRole("switch", { name: "选中即复制" });
    await expect(secondAutoCopy).not.toBeChecked();
    await chooseBackup(page, changed);
    await dialog.getByRole("checkbox", { name: "导入搜索终端" }).uncheck();
    await expect(apply).toBeEnabled();
    await secondAutoCopy.click();
    await expect(secondAutoCopy).toBeChecked();
    const concurrent = await rawPreferences(second, key);
    expect(JSON.parse(concurrent ?? "null")).toEqual({
      version: 2,
      host: "web",
      platform,
      autoCopy: true,
      terminalExit: "F12",
    });
    await apply.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("键盘设置已在另一处修改");
    expect(await rawPreferences(page, key)).toBe(concurrent);
    await dialog.getByRole("button", { name: "取消" }).click();
    await secondAutoCopy.click();
    await expect(secondAutoCopy).not.toBeChecked();

    await openImport(page);
    await chooseBackup(page, changed);
    await dialog.getByRole("checkbox", { name: "导入搜索终端" }).uncheck();
    await apply.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(settings(page).getByRole("status")).toHaveText("已应用导入的键盘配置。");
    const expected = {
      ...backup,
      autoCopy: true,
      terminalExit: "F12",
      bindings: [sidebarBinding],
    };
    expect(JSON.parse((await rawPreferences(page, key)) ?? "null")).toEqual(expected);
    await expect(secondAutoCopy).toBeChecked();
    expect(await rawPreferences(second, key)).toBe(await rawPreferences(page, key));
    await page.reload();
    expect(JSON.parse((await rawPreferences(page, key)) ?? "null")).toEqual(expected);

    await settings(page).getByRole("button", { name: "关闭设置" }).press("Enter");
    await page.getByRole("link", { name: "backup-web-probe", exact: true }).click();
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await expect(output).toHaveAttribute("data-terminal-input-active", "true");
    const before = await core.probe();
    await page.keyboard.press("Control+Shift+y");
    await expect(page.getByRole("button", { name: "展开侧栏" })).toBeVisible();
    await page.keyboard.press("x");
    const probe = core.probe;
    await expect.poll(async () => (await probe()).keys).toBe(before.keys + "78");
    await page.keyboard.press(calibratedExitKey);
    await expect(output).toBeFocused();
    const after = await probe();
    expect(after.pid).toBe(before.pid);

    await page.getByRole("button", { name: "展开侧栏" }).click();
    await openKeyboardSettings(page);
    const bare = await openImport(page);
    await chooseBackup(page, { ...backup, bindings: [bareBinding] });
    await expect(bare.apply).toBeDisabled();
    const confirmation = bare.dialog.getByRole("checkbox", { name: "确认收起侧栏可覆盖程序输入" });
    await confirmation.check();
    await expect(bare.apply).toBeEnabled();
    expect((await probe()).keys).toBe(after.keys);
    expect(JSON.parse((await rawPreferences(page, key)) ?? "null")).toEqual(expected);
    await bare.apply.press("Enter");
    await expect(bare.dialog).toBeHidden();
    expect(JSON.parse((await rawPreferences(page, key)) ?? "null")).toEqual({
      ...backup,
      terminalExit: "F12",
      bindings: [bareBinding],
    });
    await settings(page).getByRole("button", { name: "关闭设置" }).press("Enter");
    await expect(page.getByRole("button", { name: "收起侧栏" })).toBeVisible();
    await output.press("Enter");
    await expect(output).toHaveAttribute("data-terminal-input-active", "true");
    await page.keyboard.press("a");
    await expect(page.getByRole("button", { name: "展开侧栏" })).toBeVisible();
    expect((await probe()).keys).toBe(after.keys);
    // 收起侧栏可能重算网格，观察结果随 PTY 探针归档。
    writeFileSync(
      evidencePath(testInfo, `web-${browserName}-probe.json`),
      JSON.stringify({ before, after }),
    );
  } finally {
    await cleanUp(
      () => second?.close(),
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("两个同源窗口同时确认时只提交一份完整配置", async ({ page }) => {
  const root = mkdtempSync("/tmp/sigo-backup-race-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  let second: Page | undefined;
  try {
    core = await startCore(join(root, "core"), "backup-race-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await seedTerminalKeyboardCalibration(page, local.origin);
    await page.goto(new URL("?settings=keyboard", local.href).href);
    const { platform, key } = await configKey(page, "web");
    const original = await rawPreferences(page, key);
    const other = await page.context().newPage();
    second = other;
    await other.goto(page.url());
    const base = { version: 3, host: "web", platform, autoCopy: true };
    const winner = { ...base, bindings: [sidebarBinding] };
    const loser = {
      ...base,
      autoCopy: false,
      bindings: [{ action: "terminal-search", kind: "unbound", scope: "terminal" }],
    };
    const firstPreview = await openImport(page);
    const secondPreview = await openImport(other);
    await chooseBackup(page, winner);
    await chooseBackup(other, loser);
    await expect(firstPreview.apply).toBeEnabled();
    await expect(secondPreview.apply).toBeEnabled();

    await withPreferenceLock(page, key, async () => {
      await firstPreview.apply.press("Enter");
      await secondPreview.apply.press("Enter");
      expect(await rawPreferences(page, key)).toBe(original);
      expect(await rawPreferences(other, key)).toBe(original);
      await expect.poll(() => preferenceLocks(page, key, "pending")).toBe(2);
    });
    await expect(firstPreview.dialog).toBeHidden();
    await expect(secondPreview.dialog.getByRole("alert")).toContainText("键盘设置已在另一处修改");
    expect(JSON.parse((await rawPreferences(page, key)) ?? "null")).toEqual({
      ...winner,
      terminalExit: "F12",
    });
    expect(await rawPreferences(other, key)).toBe(await rawPreferences(page, key));
  } finally {
    await cleanUp(
      () => second?.close(),
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

async function snapshotPreview(
  page: Page,
  dialog: ReturnType<Page["getByRole"]>,
  testInfo: TestInfo,
  browserName: string,
) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await dialog.screenshot({
      path: evidencePath(testInfo, `web-${browserName}-preview-${colorScheme}.png`),
    });
  }
  const violations = await dialog.evaluate(async (node) => {
    const axe: unknown = Reflect.get(window, "axe");
    if (!axe || typeof axe !== "object" || !("run" in axe) || typeof axe.run !== "function") {
      throw new Error("axe 尚未加载");
    }
    const result: unknown = await Reflect.apply(axe.run, axe, [
      node,
      { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } },
    ]);
    if (!result || typeof result !== "object" || !("violations" in result)) {
      throw new Error("axe 未返回检测结果");
    }
    return result.violations;
  });
  expect(violations).toEqual([]);
}

test("等待提交期间布局变化或离开编辑时保留原配置和后续编辑焦点", async ({ page }) => {
  const root = mkdtempSync("/tmp/sigo-backup-layout-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  try {
    core = await startCore(join(root, "core"), "backup-layout-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await seedTerminalKeyboardCalibration(page, local.origin);
    await page.addInitScript(() => {
      const keyboard = new EventTarget();
      let mapped = "y";
      let holdPoll = false;
      Object.defineProperty(keyboard, "getLayoutMap", {
        value: async () => {
          if (holdPoll) {
            document.documentElement.dataset.testKeyboardLayout = "pending";
            await new Promise<void>((release) =>
              window.addEventListener("sigo-test-release-layout", () => release(), { once: true }),
            );
          }
          return new Map([["KeyY", mapped]]);
        },
      });
      Object.defineProperty(navigator, "keyboard", { value: keyboard });
      window.addEventListener("sigo-test-layout-change", () => {
        mapped = "z";
        keyboard.dispatchEvent(new Event("layoutchange"));
      });
      window.addEventListener("sigo-test-hold-layout", () => {
        holdPoll = true;
      });
      window.addEventListener("sigo-test-release-layout", () => {
        holdPoll = false;
      });
    });
    await page.goto(new URL("?settings=keyboard", local.href).href);
    const { key, platform } = await configKey(page, "web");
    const before = await rawPreferences(page, key);
    const preview = await openImport(page);
    await chooseBackup(page, {
      version: 3,
      platform,
      host: "web",
      autoCopy: true,
      bindings: [sidebarBinding],
    });
    await expect(preview.apply).toBeEnabled();
    await withPreferenceLock(page, key, async () => {
      await preview.apply.press("Enter");
      await expect.poll(() => preferenceLocks(page, key, "pending")).toBe(1);
      await page.evaluate(() => window.dispatchEvent(new Event("sigo-test-layout-change")));
    });
    await expect.poll(() => preferenceLocks(page, key, "held")).toBe(0);
    expect(await rawPreferences(page, key)).toBe(before);
    await expect(preview.dialog.getByRole("alert")).toContainText("键盘布局或可用能力已变");
    await preview.dialog.getByRole("button", { name: "取消" }).click();

    const pending = await openImport(page);
    await chooseBackup(page, {
      version: 3,
      platform,
      host: "web",
      autoCopy: true,
      bindings: [sidebarBinding],
    });
    await expect(pending.apply).toBeEnabled();
    try {
      await withPreferenceLock(page, key, async () => {
        await pending.apply.press("Enter");
        await expect.poll(() => preferenceLocks(page, key, "pending")).toBe(1);
        await page.evaluate(() => window.dispatchEvent(new Event("sigo-test-hold-layout")));
        await expect(page.locator("html")).toHaveAttribute("data-test-keyboard-layout", "pending");
      });
      await expect.poll(() => preferenceLocks(page, key, "held")).toBe(0);
      expect(await rawPreferences(page, key)).toBe(before);
      await expect(pending.dialog.getByRole("alert")).toContainText("键盘布局或可用能力已变");
    } finally {
      await page.evaluate(() => window.dispatchEvent(new Event("sigo-test-release-layout")));
    }
    await pending.dialog.getByRole("button", { name: "取消" }).click();

    const editorA = settings(page).getByRole("region", { name: "编辑收起侧栏的快捷键" });
    const openerB = settings(page).getByRole("button", { name: "编辑搜索终端的快捷键" });
    await settings(page).getByRole("button", { name: "编辑收起侧栏的快捷键" }).press("Enter");
    await withPreferenceLock(page, key, async () => {
      await editorA.getByRole("button", { name: "禁用快捷键" }).press("Enter");
      await expect(editorA).toHaveAttribute("aria-busy", "true");
      await expect.poll(() => preferenceLocks(page, key, "pending")).toBe(1);
      await openerB.press("Enter");
    });
    await expect.poll(() => preferenceLocks(page, key, "held")).toBe(0);
    const editorB = settings(page).getByRole("region", { name: "编辑搜索终端的快捷键" });
    await expect(editorB).toBeVisible();
    await expect(openerB).toBeFocused();
    expect(await rawPreferences(page, key)).toBe(before);

    const search = settings(page).getByRole("searchbox", { name: "搜索动作、按键或作用域" });
    await withPreferenceLock(page, key, async () => {
      await editorB.getByRole("button", { name: "禁用快捷键" }).press("Enter");
      await expect.poll(() => preferenceLocks(page, key, "pending")).toBe(1);
      await search.focus();
    });
    await expect(editorB).toBeHidden();
    await expect(search).toBeFocused();
    expect(JSON.parse((await rawPreferences(page, key)) ?? "null")).toEqual({
      version: 3,
      platform,
      host: "web",
      terminalExit: "F12",
      autoCopy: false,
      bindings: [{ action: "terminal-search", scope: "terminal", kind: "disabled" }],
    });
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("退出 Web 账号保留独立的整份键盘配置", async ({ page }) => {
  const site = await startAccountSite();
  try {
    const account = await createTestAccount(await site.service.d1());
    await signInAs(page, site.service, account.sessionToken);
    const home = new URL(site.webOrigin);
    home.searchParams.set("service", site.service.origin.origin);
    await page.goto(home.href);
    await expect(page.getByRole("heading", { name: "我的电脑" })).toBeVisible();
    const { key, platform } = await configKey(page, "web");
    const raw = JSON.stringify({
      version: 3,
      host: "web",
      platform,
      autoCopy: true,
      terminalExit: "F9",
      bindings: [sidebarBinding],
    });
    await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key, raw });
    await page.getByRole("button", { name: "退出登录" }).click();
    await expect(page.getByRole("heading", { name: "登录 Sigo" })).toBeVisible();
    expect(await rawPreferences(page, key)).toBe(raw);
  } finally {
    await site.dispose();
  }
});

test("Web 浏览器缺少协调能力时说明限制并保留退出路径", async ({ page }) => {
  const root = mkdtempSync("/tmp/sigo-backup-without-locks-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  try {
    core = await startCore(join(root, "core"), "backup-fallback-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await seedTerminalKeyboardCalibration(page, local.origin);
    await page.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
    await page.goto(new URL("?settings=keyboard", local.href).href);
    const { key, platform } = await configKey(page, "web");
    await expect(settings(page).getByText(/当前宿主无法协调多个窗口的保存/)).toBeVisible();
    await expect(settings(page).getByRole("button", { name: "导入配置" })).toBeDisabled();
    await expect(settings(page).getByRole("button", { name: "恢复全部默认" })).toBeDisabled();
    await expect(settings(page).getByRole("button", { name: "导出配置" })).toBeEnabled();
    const clipboard = page.getByRole("switch", { name: "选中即复制" });
    await clipboard.click();
    await expect(clipboard).toBeChecked();
    const sidebarEdit = settings(page).getByRole("button", { name: "编辑收起侧栏的快捷键" });
    const sidebarEditor = settings(page).getByRole("region", { name: "编辑收起侧栏的快捷键" });
    await sidebarEdit.press("Enter");
    await sidebarEditor.getByRole("button", { name: "禁用快捷键" }).press("Enter");
    await expect(sidebarEditor).toBeHidden();
    await sidebarEdit.press("Enter");
    await sidebarEditor.getByRole("button", { name: "恢复此动作默认" }).press("Enter");
    await expect(sidebarEditor).toBeHidden();
    await settings(page).getByRole("button", { name: "关闭设置" }).press("Enter");
    await page.getByRole("link", { name: "backup-fallback-probe", exact: true }).click();
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await expect(output).toHaveAttribute("data-terminal-input-active", "true");
    await page.keyboard.press(calibratedExitKey);
    await expect(output).toBeFocused();
    expect(JSON.parse((await rawPreferences(page, key)) ?? "null")).toEqual({
      version: 3,
      host: "web",
      platform,
      autoCopy: true,
      terminalExit: "F12",
      bindings: [],
    });
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("桌面确认导入后重启仍有有效绑定，单项与全部恢复同步菜单 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !process.env.SIGO_TEST_HC,
    "需要 Electron 图形会话及真实隔离 core",
  );
  test.setTimeout(75_000);
  const testInfo = test.info();
  const root = mkdtempSync("/tmp/sigo-backup-desktop-");
  const socket = join(root, "herdr-core", "default.sock");
  const options = { env: { HC_SOCKET: socket } };
  const hint = process.platform === "darwin" ? "⌃⇧KeyY" : "Ctrl+Shift+KeyY";
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    core = await startCore(join(root, "core"), "backup-desktop-probe", socket);
    app = await launchDesktop(root, undefined, options);
    let page = await app.firstWindow();
    await openKeyboardSettings(page);
    const { platform, key } = await configKey(page, "desktop");
    const backup = {
      version: 3,
      host: "desktop",
      platform,
      autoCopy: true,
      bindings: [sidebarBinding],
    };
    const first = await openImport(page);
    await chooseBackup(page, backup);
    await expect(first.apply).toBeEnabled();
    await first.apply.click();
    await expect(first.dialog).toBeHidden();
    const saved = await rawPreferences(page, key);
    expect(JSON.parse(saved ?? "null")).toEqual(backup);

    await closeDesktopWindow(app);
    await app.close();
    app = undefined;
    app = await launchDesktop(root, undefined, options);
    page = await app.firstWindow();
    await page.getByRole("link", { name: "backup-desktop-probe", exact: true }).click();
    const output = page.getByRole("region", { name: "终端画面" });
    expect(await rawPreferences(page, key)).toBe(saved);
    await expect.poll(() => sidebarMenuLabel(app!)).toContain(hint);

    await output.focus();
    await nativeKey(app, "Enter");
    await expect(output).toHaveAttribute("data-terminal-input-active", "true");
    const before = await core.probe();
    await nativeKey(app, "Y", ["control", "shift"]);
    await expect(page.getByRole("button", { name: "展开侧栏" })).toBeVisible();
    await nativeKey(app, "Escape", ["shift"]);
    await expect(output).toBeFocused();
    const after = await core.probe();
    expect(after.keys).toBe(before.keys);
    expect(after.pid).toBe(before.pid);
    writeFileSync(
      evidencePath(testInfo, "desktop-probe.json"),
      JSON.stringify({ before, after, saved }),
    );

    await expect.poll(() => sidebarMenuLabel(app!)).toContain("展开侧栏");
    await page.getByRole("button", { name: "展开侧栏" }).click();
    await openKeyboardSettings(page);
    const search = settings(page).getByRole("searchbox", { name: "搜索动作、按键或作用域" });
    await search.fill("收起侧栏");
    await settings(page).getByRole("button", { name: "编辑收起侧栏的快捷键" }).press("Enter");
    await settings(page).getByRole("button", { name: "恢复此动作默认" }).press("Enter");
    await expect.poll(() => sidebarMenuLabel(app!)).not.toContain(hint);
    expect(JSON.parse((await rawPreferences(page, key)) ?? "null")).toEqual({
      ...backup,
      bindings: [],
    });

    await settings(page).getByRole("button", { name: "恢复全部默认" }).press("Enter");
    const confirmation = page.getByRole("dialog", { name: "恢复全部默认" });
    await expect(confirmation.getByText(/Shift\+Escape/)).toBeVisible();
    await confirmation.screenshot({ path: evidencePath(testInfo, "desktop-restore.png") });
    await confirmation.getByRole("button", { name: "确认恢复全部" }).press("Enter");
    await expect(confirmation).toBeHidden();
    expect(JSON.parse((await rawPreferences(page, key)) ?? "null")).toEqual({
      ...backup,
      autoCopy: false,
      bindings: [],
    });
  } finally {
    await cleanUp(
      () => app && closeDesktopWindow(app),
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

async function closeDesktopWindow(app: Awaited<ReturnType<typeof launchDesktop>>) {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await expect.poll(() => app.windows().length).toBe(0);
}

async function openKeyboardSettings(page: Page) {
  await page.getByRole("button", { name: "跳转到终端或 Space" }).click();
  await page
    .getByRole("dialog", { name: "命令面板" })
    .getByRole("button", { name: "快捷键设置" })
    .click();
}

function sidebarMenuLabel(app: Awaited<ReturnType<typeof launchDesktop>>) {
  return app.evaluate(
    ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("toggle-sidebar")?.label,
  );
}
