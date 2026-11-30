import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { cleanUp, evidenceDir, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey, type Modifier } from "./desktop-keyboard.ts";

test("原生侧栏按键、菜单和按钮共享当前动作 @desktop", async () => {
  const hc = process.env.SIGO_TEST_HC;
  test.skip(!hc || process.env.SIGO_TEST_DESKTOP !== "1", "需要 Electron 图形会话和隔离 hc。");
  const temp = mkdtempSync("/tmp/sk-");
  const root = join(temp, "core");
  const socket = join(root, "herdr-core", "default.sock");
  const apple = process.platform === "darwin";
  const shortcut = apple ? "⌘B" : "Ctrl+Shift+B";
  const mods: Modifier[] = apple ? ["meta"] : ["control", "shift"];

  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    core = await startCore(root, "shortcut-probe", socket, { mode: "keyboard-events" });
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    const collapse = page.getByRole("button", { name: "收起侧栏" });
    const expand = page.getByRole("button", { name: "展开侧栏" });
    await expect(collapse).toBeVisible();
    await expect(collapse).toHaveAttribute("title", `收起侧栏 ${shortcut}`);

    await page.getByRole("link", { name: "shortcut-probe", exact: true }).click();
    const output = page.getByRole("region", { name: "终端画面" }).first();
    await output.focus();
    await nativeKey(app, "Enter");
    await expect(output).toHaveAttribute("data-terminal-input-active", "true");
    await nativeKey(app, "X");
    await expect
      .poll(async () => (await core!.probe()).keys)
      .toBe("1b5b313230751b5b3132303b313a3375");
    const before = await core.probe();
    expect(before.pid).toBeDefined();

    await app.evaluate(({ BrowserWindow, Menu }) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents;
      const nativePhases: string[] = [];
      contents?.on("before-input-event", (_event, input) => {
        if (input.key.toLowerCase() === "b")
          nativePhases.push(input.isAutoRepeat ? "repeat" : input.type);
      });
      Reflect.set(globalThis, "sidebarNativePhases", nativePhases);
      Reflect.set(
        globalThis,
        "staleSidebarItem",
        Menu.getApplicationMenu()?.getMenuItemById("toggle-sidebar"),
      );
    });
    await nativeKey(app, "B", mods, 2);
    await expect(expand).toBeVisible();
    await expect(expand).toHaveAttribute("title", `展开侧栏 ${shortcut}`);
    await expect
      .poll(() => app!.evaluate(() => Reflect.get(globalThis, "sidebarNativePhases")))
      .toEqual(["keyDown", "repeat", "repeat", "keyUp"]);
    await expect.poll(() => core!.probe()).toMatchObject({ keys: before.keys, pid: before.pid });
    if (apple) {
      await nativeKey(app, "\\", mods);
      await expect(expand).toBeVisible();
    }

    await expect
      .poll(() =>
        app!.evaluate(
          ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("toggle-sidebar")?.label,
        ),
      )
      .toBe(`展开侧栏  ${shortcut}`);
    await app.evaluate(() => {
      const old: unknown = Reflect.get(globalThis, "staleSidebarItem");
      if (old instanceof Object && "click" in old && typeof old.click === "function") old.click();
    });
    await expect(expand).toBeVisible();
    await app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById("toggle-sidebar");
      if (!item?.enabled) throw new Error("原生菜单项不可用。");
      item.click();
    });
    await expect(collapse).toBeVisible();
    await page.getByRole("button", { name: "跳转到终端或 Space" }).click();
    const palette = page.getByRole("dialog", { name: "命令面板" });
    await expect(palette).toBeVisible();
    await expect
      .poll(() =>
        app!.evaluate(
          ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("toggle-sidebar")?.enabled,
        ),
      )
      .toBe(false);
    const field = palette.getByRole("combobox");
    await expect(field).toBeFocused();
    await field.evaluate((input) => {
      input.addEventListener("keydown", (event: Event) => {
        if (event instanceof KeyboardEvent && event.key.toLowerCase() === "b")
          input.dataset.delivered = "true";
      });
    });
    await nativeKey(app, "B", mods);
    await expect(field).toHaveAttribute("data-delivered", "true");
    await nativeKey(app, "Escape");
    await expect(palette).toBeHidden();
    await expect(collapse).toBeVisible();
    await collapse.click();
    await expect(expand).toBeVisible();
    const evidence = evidenceDir("SIGO-230");
    await page.screenshot({ path: join(evidence, "desktop-sidebar-collapsed.png") });
    await expand.click();
    await expect(collapse).toBeVisible();

    await page.screenshot({ path: join(evidence, "desktop-sidebar-expanded.png") });
    writeFileSync(
      join(evidence, "desktop-probe.json"),
      JSON.stringify({ before, after: await core.probe() }, null, 2),
    );
    // 通过浏览器边界模拟布局能力缺失，继续走真实 Electron 按键和菜单路径。
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "keyboard", { value: undefined });
    });
    await page.reload();
    await expect(collapse).toHaveAttribute("title", "收起侧栏 当前布局无法确认");
    await collapse.focus();
    await collapse.evaluate((button) => {
      button.addEventListener("keydown", (event: Event) => {
        if (event instanceof KeyboardEvent && event.key.toLowerCase() === "b")
          button.dataset.delivered = "true";
      });
    });
    await nativeKey(app, "B", mods);
    await expect(collapse).toHaveAttribute("data-delivered", "true");
    await expect(collapse).toBeVisible();
    await expect
      .poll(() =>
        app!.evaluate(
          ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("toggle-sidebar")?.label,
        ),
      )
      .toBe("收起侧栏  当前布局无法确认");
    await app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById("toggle-sidebar");
      if (!item?.enabled) throw new Error("布局未知时原生菜单项应可用。");
      item.click();
    });
    await expect(expand).toBeVisible();

    writeFileSync(
      join(evidence, "desktop-host.json"),
      JSON.stringify(await app.evaluate(() => process.versions), null, 2),
    );
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(temp, { recursive: true, force: true }),
    );
  }
});
