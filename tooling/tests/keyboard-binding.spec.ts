import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { cleanUp, evidenceDir, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey, type Modifier } from "./desktop-keyboard.ts";
import { startLocalEnvironment } from "./local-environment.ts";
import { calibratedExitKey } from "./terminal-keyboard-fixture.ts";

test("Web 编辑器可用键盘录制、拒绝退出键并确认重叠绑定", async ({ page, browserName }) => {
  const root = mkdtempSync("/tmp/sigo-binding-web-");
  const evidence = evidenceDir("SIGO-241");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  try {
    core = await startCore(join(root, "core"), "binding-web-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript({
      path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    });
    await page.goto(local.href);
    await page.getByRole("button", { name: "跳转到终端或 Space" }).press("Enter");
    await page
      .getByRole("dialog", { name: "命令面板" })
      .getByRole("button", { name: "快捷键设置" })
      .press("Enter");
    const settings = page.getByRole("dialog", { name: "设置" });
    await expect(settings).toBeVisible();
    const search = settings.getByRole("searchbox", { name: "搜索动作、按键或作用域" });
    const apple = await page.evaluate(() => navigator.userAgent.includes("Macintosh"));
    await search.fill("搜索终端");
    const searchAction = settings.getByRole("listitem").filter({ hasText: "搜索终端" });
    await expect(searchAction).toContainText(apple ? "⌘F" : "Ctrl+Shift+F");
    await expect(searchAction.getByRole("button", { name: "编辑搜索终端的快捷键" })).toBeVisible();
    await search.fill("收起侧栏");
    await settings.getByRole("button", { name: "编辑收起侧栏的快捷键" }).press("Enter");
    const editor = settings.getByRole("region", { name: "编辑收起侧栏的快捷键" });
    await expect(editor.getByLabel("作用域")).toHaveValue("terminal");
    const capture = editor.getByRole("button", { name: "录制组合" });
    await capture.press("Enter");
    await capture.press("Escape");
    await expect(settings).toBeVisible();
    await expect(editor.getByRole("status")).toHaveText("已取消录制。");
    await capture.press("Enter");
    await capture.press("Control+Shift+F9");
    await expect(editor.getByText("此组合由系统或浏览器保留。请选择其他组合。")).toBeVisible();
    await expect(editor.getByRole("button", { name: "保存绑定" })).toBeDisabled();

    await editor.getByRole("radio", { name: "物理位置" }).check();
    await capture.press("Enter");
    await capture.press(apple ? "Meta+d" : "Control+Shift+o");
    await expect(editor.getByText(/此键与.*「向右拆分」.*的作用域重叠/)).toBeVisible();
    const save = editor.getByRole("button", { name: "保存绑定" });
    await expect(save).toBeDisabled();
    await page.screenshot({ path: join(evidence, `web-${browserName}-binding-conflict.png`) });

    const violations = await settings.evaluate(async (element) => {
      const axe: unknown = Reflect.get(window, "axe");
      if (!axe || typeof axe !== "object" || !("run" in axe) || typeof axe.run !== "function")
        throw new Error("axe 尚未加载。");
      const result: unknown = await Reflect.apply(axe.run, axe, [
        element,
        {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
        },
      ]);
      if (!result || typeof result !== "object" || !("violations" in result))
        throw new Error("axe 未返回检测结果。");
      return result.violations;
    });
    expect(violations).toEqual([]);
    await editor.getByRole("checkbox", { name: "解除冲突动作的绑定" }).check();
    await save.press("Enter");
    await expect(editor).toBeHidden();
    await expect(settings.getByRole("status")).toContainText("已保存绑定");
    await search.fill("向右拆分");
    await expect(settings.getByRole("listitem").filter({ hasText: "向右拆分" })).toContainText(
      "无键",
    );
    await search.fill("返回输出区");
    const exit = settings.getByRole("listitem").filter({ hasText: "返回输出区" });
    await expect(exit).toContainText("Ctrl + Shift + F12");
    await expect(exit.getByRole("button", { name: /编辑/ })).toHaveCount(0);
    await page.reload();
    await search.fill("向右拆分");
    await expect(settings.getByRole("listitem").filter({ hasText: "向右拆分" })).toContainText(
      "无键",
    );
    await settings.getByRole("button", { name: "关闭设置" }).press("Enter");
    await page.getByRole("link", { name: "binding-web-probe", exact: true }).click();
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await expect(output).toHaveAttribute("data-terminal-input-active", "true");
    const before = await core.probe();
    await page.keyboard.press(apple ? "Meta+d" : "Control+Shift+o");
    await expect(page.getByRole("button", { name: "展开侧栏" })).toBeVisible();
    await page.keyboard.press("x");
    await expect.poll(async () => (await core!.probe()).keys).toBe(before.keys + "78");
    await page.keyboard.press(calibratedExitKey);
    await expect(output).toBeFocused();
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("另一页改变冲突动作后，编辑器要求重新确认", async ({ page, context }) => {
  const root = mkdtempSync("/tmp/sigo-binding-cross-page-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  const second = await context.newPage();
  try {
    core = await startCore(join(root, "core"), "binding-cross-page");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    const keyboard = new URL(local.href);
    keyboard.searchParams.set("settings", "keyboard");
    await page.goto(keyboard.href);
    await second.goto(local.href);
    const settings = page.getByRole("dialog", { name: "设置" });
    await settings.getByRole("searchbox", { name: "搜索动作、按键或作用域" }).fill("收起侧栏");
    await settings.getByRole("button", { name: "编辑收起侧栏的快捷键" }).click();
    const editor = settings.getByRole("region", { name: "编辑收起侧栏的快捷键" });
    await editor.getByRole("radio", { name: "物理位置" }).check();
    const apple = await page.evaluate(() => navigator.userAgent.includes("Macintosh"));
    const capture = editor.getByRole("button", { name: "录制组合" });
    await capture.press("Enter");
    await capture.press(apple ? "Meta+d" : "Control+Shift+o");
    const confirm = editor.getByRole("checkbox", { name: "解除冲突动作的绑定" });
    await expect(editor.getByText(/此键与.*「向右拆分」/)).toBeVisible();
    await confirm.check();
    await expect(editor.getByRole("button", { name: "保存绑定" })).toBeEnabled();

    await second.evaluate((isMac) => {
      const platform = isMac
        ? "macos"
        : navigator.userAgent.includes("Windows")
          ? "windows"
          : "linux";
      localStorage.setItem(
        `sigo:keyboard:web:${platform}`,
        JSON.stringify({
          version: 3,
          host: "web",
          platform,
          autoCopy: false,
          terminalExit: "F12",
          bindings: [
            { action: "split-right", scope: "terminal", kind: "unbound" },
            {
              action: "keyboard-settings",
              scope: "terminal",
              kind: "bind",
              trigger: {
                kind: "physical",
                code: isMac ? "KeyD" : "KeyO",
                modifiers: isMac ? ["Meta"] : ["Control", "Shift"],
              },
            },
          ],
        }),
      );
    }, apple);
    await expect(editor.getByText(/此键与.*「快捷键设置」/)).toBeVisible();
    await expect(confirm).not.toBeChecked();
    await expect(editor.getByRole("button", { name: "保存绑定" })).toBeDisabled();
  } finally {
    await cleanUp(
      () => second.close(),
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("桌面录制侧栏组合并同步菜单，把旧键和解除的组合交还增强终端 @desktop", async () => {
  test.skip(
    !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
    "需要 Electron 图形会话和隔离 hc。",
  );
  const parent = mkdtempSync("/tmp/sigo-binding-");
  const root = join(parent, "core");
  const socket = join(root, "herdr-core", "default.sock");
  const apple = process.platform === "darwin";
  const oldModifiers: Modifier[] = apple ? ["meta"] : ["control", "shift"];
  const newModifiers: Modifier[] = ["control", "shift"];
  const hint = apple ? "⌃⇧Y" : "Ctrl+Shift+Y";
  const evidence = evidenceDir("SIGO-241");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    core = await startCore(root, "binding-probe", socket, { mode: "keyboard-events" });
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    const settings = page.getByRole("dialog", { name: "设置" });
    const search = settings.getByRole("searchbox", { name: "搜索动作、按键或作用域" });
    const output = page.getByRole("region", { name: "终端画面" }).first();
    const collapse = page.getByRole("button", { name: "收起侧栏" });
    const expand = page.getByRole("button", { name: "展开侧栏" });
    const row = settings.getByRole("listitem").filter({ hasText: "收起侧栏" });

    async function editSidebar() {
      await page.getByRole("button", { name: "跳转到终端或 Space" }).click();
      await page
        .getByRole("dialog", { name: "命令面板" })
        .getByRole("button", { name: "快捷键设置" })
        .click();
      await search.fill("收起侧栏");
      const edit = row.getByRole("button", { name: "编辑收起侧栏的快捷键" });
      await edit.press("Enter");
      return { edit, editor: row.getByRole("region", { name: "编辑收起侧栏的快捷键" }) };
    }

    async function closeAndFocusTerminal() {
      await settings.getByRole("button", { name: "关闭设置" }).click();
      await expect(settings).toBeHidden();
      await output.focus();
      await nativeKey(app!, "Enter");
      await expect(output).toHaveAttribute("data-terminal-input-active", "true");
    }

    function sidebarMenuLabel() {
      return app!.evaluate(
        ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("toggle-sidebar")?.label,
      );
    }

    await page.getByRole("link", { name: "binding-probe", exact: true }).click();
    await expect(
      page.getByText("程序正在处理滚动，暂不能回看历史。", { exact: true }),
    ).toBeVisible();
    const { edit, editor } = await editSidebar();
    await editor.getByLabel("作用域").selectOption("terminal");
    const capture = editor.getByRole("button", { name: "录制组合" });
    await capture.press("Enter");
    await expect(capture).toBeFocused();
    await expect(capture).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: join(evidence, "desktop-recording.png") });
    await nativeKey(app, "Y", newModifiers);
    await expect(editor.getByRole("status")).toContainText(hint);
    await editor.getByRole("button", { name: "保存绑定" }).press("Enter");
    await expect(editor).toBeHidden();
    await expect(edit).toBeFocused();
    await expect(row).toContainText(hint);

    await closeAndFocusTerminal();
    const before = await core.probe();
    await expect.poll(sidebarMenuLabel).toBe(`收起侧栏  ${hint}`);
    await nativeKey(app, "Y", newModifiers, 1);
    await expect(expand).toBeVisible();
    expect((await core.probe()).keys).toBe(before.keys);

    await nativeKey(app, "B", oldModifiers);
    const oldKey = apple ? "\x1b[98;9u\x1b[98;9:3u" : "\x1b[98;6u\x1b[98;6:3u";
    const afterOldKey = before.keys + Buffer.from(oldKey).toString("hex");
    await expect.poll(async () => (await core!.probe()).keys).toBe(afterOldKey);
    await expect(expand).toBeVisible();
    await expand.click();

    const edited = await editSidebar();
    await edited.editor.getByRole("button", { name: "交给终端" }).press("Enter");
    await expect(row).toContainText("交给终端 · 无应用键");
    await page.screenshot({ path: join(evidence, "desktop-pass-to-terminal.png") });
    await page.reload();
    await expect(settings.getByRole("heading", { name: "快捷键", exact: true })).toBeVisible();
    await search.fill("收起侧栏");
    await expect(row).toContainText("交给终端 · 无应用键");
    await closeAndFocusTerminal();
    await expect.poll(sidebarMenuLabel).toBe("收起侧栏");

    await nativeKey(app, "Y", newModifiers);
    const released = Buffer.from("\x1b[121;6u\x1b[121;6:3u").toString("hex");
    await expect.poll(async () => (await core!.probe()).keys).toBe(afterOldKey + released);
    await expect(collapse).toBeVisible();
    const after = await core.probe();
    expect(after.pid).toBe(before.pid);
    writeFileSync(
      join(evidence, "desktop-rebinding-probe.json"),
      JSON.stringify({ before, after }, null, 2),
    );
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(parent, { recursive: true, force: true }),
    );
  }
});

test("交给终端影响另一个作用域中的绑定时须先确认 @desktop", async () => {
  test.skip(
    !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
    "需要 Electron 图形会话和隔离 hc。",
  );
  const parent = mkdtempSync("/tmp/sigo-binding-scope-");
  const root = join(parent, "core");
  const socket = join(root, "herdr-core", "default.sock");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    core = await startCore(root, "binding-scope", socket);
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    await expect(page.getByRole("button", { name: "收起侧栏" })).toBeVisible();
    await page.evaluate(() => {
      const { userAgent } = navigator;
      const platform = userAgent.includes("Macintosh")
        ? "macos"
        : userAgent.includes("Windows")
          ? "windows"
          : "linux";
      const trigger = { kind: "named", key: "F8", modifiers: [] };
      localStorage.setItem(
        `sigo:keyboard:desktop:${platform}`,
        JSON.stringify({
          version: 3,
          host: "desktop",
          platform,
          autoCopy: false,
          bindings: [
            { action: "toggle-sidebar", scope: "workbench", kind: "bind", trigger },
            {
              action: "command-palette",
              scope: "terminal",
              kind: "bind",
              trigger,
              allowProgramInput: true,
            },
          ],
        }),
      );
    });
    const url = new URL(page.url());
    url.searchParams.set("settings", "keyboard");
    await page.goto(url.href);
    const settings = page.getByRole("dialog", { name: "设置" });
    const search = settings.getByRole("searchbox", { name: "搜索动作、按键或作用域" });
    await search.fill("收起侧栏");
    await settings.getByRole("button", { name: "编辑收起侧栏的快捷键" }).click();
    const editor = settings.getByRole("region", { name: "编辑收起侧栏的快捷键" });
    await editor.getByRole("button", { name: "交给终端" }).click();
    await expect(editor.getByText(/「命令面板」.*无键/)).toBeVisible();
    const apply = editor.getByRole("button", { name: "确认交给终端" });
    await expect(apply).toBeDisabled();
    await editor.getByRole("checkbox", { name: "解除冲突动作的绑定" }).check();
    await apply.click();
    await expect(editor).toBeHidden();
    await search.fill("命令面板");
    await expect(settings.getByRole("listitem").filter({ hasText: "命令面板" })).toContainText(
      "无键",
    );
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(parent, { recursive: true, force: true }),
    );
  }
});

test("面板 Ctrl+J 重绑不会抢走搜索框的下一项导航 @desktop", async () => {
  test.skip(
    !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
    "需要 Electron 图形会话和隔离 hc。",
  );
  const parent = mkdtempSync("/tmp/sigo-binding-palette-");
  const root = join(parent, "core");
  const socket = join(root, "herdr-core", "default.sock");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    core = await startCore(root, "binding-palette-one", socket, {
      extraTerminals: ["binding-palette-two"],
    });
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    const open = page.getByRole("button", { name: "跳转到终端或 Space" });
    await expect(open).toBeVisible();
    await page.evaluate(() => {
      const ua = navigator.userAgent;
      const platform = ua.includes("Macintosh")
        ? "macos"
        : ua.includes("Windows")
          ? "windows"
          : "linux";
      localStorage.setItem(
        `sigo:keyboard:desktop:${platform}`,
        JSON.stringify({
          version: 3,
          host: "desktop",
          platform,
          autoCopy: false,
          bindings: [
            {
              action: "command-palette",
              scope: "workbench",
              kind: "bind",
              trigger: { kind: "character", key: "j", modifiers: ["Control"] },
            },
          ],
        }),
      );
    });
    await page.reload();
    await open.click();
    const palette = page.getByRole("dialog", { name: "命令面板" });
    const search = palette.getByRole("combobox");
    await expect(search).toBeFocused();
    await search.fill("binding-palette-");
    const options = palette.getByRole("option");
    await expect(options).toHaveCount(2);
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await nativeKey(app, "J", ["control"]);
    await expect(palette).toBeVisible();
    await expect(search).toBeFocused();
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(parent, { recursive: true, force: true }),
    );
  }
});
