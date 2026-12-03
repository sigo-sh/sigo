import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { installApiProbe } from "./api-probe.ts";
import { layoutRpc } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey, type Modifier } from "./desktop-keyboard.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// F3（SIGO-106）：工作台工具栏与桌面 ⇧⌘P 打开命令面板；能搜普通 live 终端、上报过 agent 状态的终端和 Space，
// 动作（新建终端、新建 Space、设置、添加手机）能执行；Web 上 ⌘T 留给浏览器，新建终端走命令面板。
// 期望值来自独立来源：终端名和地址由 hc 启动时给出，Space 直接写 core 的 herdr-app 布局文档。
// 浏览器打本机工作台（本机主人身份，ADR-0014）跑一遍；桌面只验原生壳能力：终端有焦点时 ⇧⌘P 经 Electron WebContents 派发，以及桌面独有的 ⌘T 提示。本机页面与桌面一样有「添加手机」（有本机环境连接即有，SIGO-166）。

const hc = process.env.SIGO_TEST_HC;

const PROBE = String.raw`
import sys
def report(fields): print('\x1b]7501;' + fields + '\x1b\\', end='', flush=True)
for line in sys.stdin:
    command = line.strip()
    if command == 'b': report('state=blocked:kind=question')
    elif command == 'w': report('state=working')
    elif command == 'q': sys.exit(0)
`;

function isolatedCore(root: string, socket: string) {
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: root,
    HC_SOCKET: socket,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  const core = (...args: string[]) =>
    execFileSync(hc!, args, { env, cwd: root, encoding: "utf8", timeout: 15_000 });
  writeFileSync(join(root, "probe.py"), PROBE);
  return {
    core,
    start() {
      core("server", "start");
      const probe = JSON.parse(
        core(
          "run",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--name",
          "palette-agent",
          "python3",
          "-u",
          join(root, "probe.py"),
        ),
      ) as { address: string };
      const shell = JSON.parse(
        core(
          "run",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--name",
          "palette-shell",
          "/bin/sleep",
          "120",
        ),
      ) as { address: string };
      return { agent: probe.address, shell: shell.address };
    },
    report(address: string, command: string) {
      core("keys", address, command, "enter");
    },
    stop() {
      core("server", "stop");
    },
  };
}

function space(id: string, name: string, terminal: string, tabName = "Main") {
  return {
    id,
    name,
    folder: "",
    tabs: [
      {
        id: `tb-${id}`,
        name: tabName,
        root: {
          type: "row",
          id: `tb-${id}`,
          children: [{ id: `p-${id}`, type: "block", content: { terminal } }],
        },
      },
    ],
  };
}

async function writeSpaces(socketPath: string, spaces: object[]) {
  const read = await layoutRpc(socketPath, "doc.get");
  const version = (read.result as { version: number }).version;
  const reply = await layoutRpc(socketPath, "doc.set", { version, value: { spaces } });
  expect(reply.result).toEqual({ version: version + 1 });
}

const paletteOf = (page: Page) => page.getByRole("dialog", { name: "命令面板" });

async function openPalette(page: Page) {
  await page
    .getByRole("complementary", { name: "侧栏" })
    .getByRole("button", { name: "跳转到终端或 Space" })
    .click();
  const palette = paletteOf(page);
  await expect(palette).toBeVisible();
  return palette;
}

async function searchPalette(page: Page, query: string) {
  const palette = await openPalette(page);
  await palette.getByPlaceholder("搜索终端、Space 或命令").fill(query);
  return palette;
}

test("浏览器：从工具栏打开命令面板，搜索终端、Space 并执行动作", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(180_000);
  const root = mkdtempSync("/tmp/sigo-palette-web-");
  const socket = join(root, "hc.sock");
  const { core, start, report, stop } = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  try {
    const { agent, shell } = start();
    started = true;
    report(agent, "b");
    await writeSpaces(socket, [
      space("sp-palette", "Palette Space", shell),
      space("sp-probe", "Probe Space", agent),
    ]);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    const layoutProbe = await installApiProbe(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(local.href);
    const sidebar = page.getByRole("complementary", { name: "侧栏" });
    await expect(sidebar.getByRole("button", { name: "跳转到终端或 Space" })).toBeVisible({
      timeout: 20_000,
    });
    // Inbox 的已上报终端和布局里的普通终端都等在侧栏。
    await expect(sidebar.locator(`[data-inbox-entry*='"${agent}"']`)).toBeVisible({
      timeout: 20_000,
    });

    // 点搜索框打开；新建终端列出但不写 ⌘T（Web 上留给浏览器）；本机页面有本机环境连接，列出「添加手机」。
    let palette = await openPalette(page);
    await expect(palette.getByRole("option", { name: /^新建终端/ })).toContainText("未绑定");
    await expect(palette.getByRole("option", { name: /^添加手机/ })).toBeVisible();
    await expect(palette.getByRole("option", { name: /^设置/ })).toBeVisible();

    // 普通 live 终端：搜名字、选中打开。布局里有它时就地呈现（SIGO-298）：留在工作台、焦点落在它的窗格，
    // 不进单终端页。它就在当前显示的 Space：地址不变。
    const focusedCard = page.locator('[data-slot="pane-card"][data-focused="true"]:visible');
    await palette.getByPlaceholder("搜索终端、Space 或命令").fill("palette-shell");
    await palette.getByRole("option", { name: /^palette-shell/ }).click();
    await expect(paletteOf(page)).toBeHidden();
    await expect(focusedCard).toContainText("palette-shell", { timeout: 20_000 });
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-palette-terminal.png"),
    });
    expect(page.url()).not.toContain("/terminals/");

    // Web 的 ⌘K 留给浏览器，命令面板仍可从工具栏进入。
    await page.getByRole("region", { name: "终端画面" }).first().focus();
    await page.keyboard.press("Meta+k");
    await expect(paletteOf(page)).toHaveCount(0);
    await sidebar.getByRole("button", { name: "跳转到终端或 Space" }).press("Enter");
    palette = paletteOf(page);
    await expect(palette).toBeVisible();
    // 上报过 agent 状态的终端（Inbox 条目）也能搜到；在另一个 Space：就地切过去。
    await palette.getByPlaceholder("搜索终端、Space 或命令").fill("palette-agent");
    await palette.getByRole("option", { name: /^palette-agent/ }).click();
    await expect(page).toHaveURL(/space=sp-probe/, { timeout: 20_000 });
    await expect(focusedCard).toContainText("palette-agent");
    expect(page.url()).not.toContain("/terminals/");
    await page.goBack();
    await expect(page.getByRole("region", { name: "标签栏" })).toContainText("Palette Space");

    // Space：选中后主区切到该 Space。
    palette = await searchPalette(page, "Palette Space");
    await palette.getByRole("option", { name: /^Palette Space / }).click();
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText("Palette Space", {
      timeout: 20_000,
    });

    // Web 上 ⌘T 由浏览器保留：页面不拦（不 preventDefault），也不打开新建终端弹窗。
    const browserKept = await page.evaluate((apple) => {
      const event = new KeyboardEvent("keydown", {
        key: "t",
        code: "KeyT",
        metaKey: apple,
        ctrlKey: !apple,
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(event);
      return !event.defaultPrevented;
    }, process.platform === "darwin");
    expect(browserKept).toBe(true);
    const newTerminal = page.getByRole("dialog", { name: "新建终端" });
    await expect(newTerminal).toHaveCount(0);
    // 标签栏 `+` 的提示里也不写 ⌘T。
    await expect(
      page.getByRole("region", { name: "标签栏" }).getByRole("button", { name: "新建终端" }),
    ).toHaveAttribute("title", "新建终端");

    // 动作：新建终端打开弹窗，在新标签里开登录 shell，core 里核对 labels 和进程。
    palette = await searchPalette(page, "新建终端");
    await palette.getByRole("option", { name: /^新建终端/ }).click();
    await expect(newTerminal).toBeVisible();
    await expect(newTerminal.getByRole("button", { name: "在哪里" })).toContainText(
      "Palette Space",
    );
    await newTerminal.getByRole("radio", { name: /shell/ }).click();
    const title = newTerminal.getByLabel("任务名");
    await title.fill("网页任务");
    await title.dispatchEvent("keydown", { key: "Escape", code: "Escape", isComposing: true });
    await expect(newTerminal).toBeVisible();
    await newTerminal.getByRole("button", { name: /创建/ }).click();
    await expect(newTerminal).toHaveCount(0);
    await expect(
      page.getByRole("tablist", { name: "标签" }).getByRole("tab", { name: "网页任务" }),
    ).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
    // 新终端的地址从布局里取（新标签的第一个窗格），再到 core 里核对。
    const layout = (await layoutRpc(socket, "doc.get")).result.value;
    const madeTab = layout.spaces[0].tabs.find(({ name }: { name: string }) => name === "网页任务");
    const made = { address: madeTab?.root.children[0].content.terminal as string };
    expect(made.address).toMatch(/^t\d+$/);
    const facts = JSON.parse(core("get", made.address, "--json"));
    expect(facts).toMatchObject({
      state: "live",
      labels: {
        "herdr.space": "sp-palette",
        "herdr.tab": madeTab?.id as string,
        "sigo.name": "网页任务",
      },
    });
    expect(facts.argv.slice(1)).toEqual(["-l"]);
    expect(facts.pid).toBeGreaterThan(0);
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-new-terminal.png"),
    });

    palette = await searchPalette(page, "重命名标签");
    await palette.getByRole("option", { name: /^重命名标签/ }).click();
    const tabName = page.getByLabel("标签名称");
    await expect(tabName).toBeFocused();
    await tabName.fill("未提交的名称");
    await tabName.press("Escape");
    const createdTab = page.getByRole("tab", { name: "网页任务" });
    await expect(createdTab).toBeVisible();

    await layoutProbe.holdReply("/api/layout/edit", '"close-tab"');
    try {
      palette = await searchPalette(page, "关闭标签");
      await palette.getByRole("option", { name: /^关闭标签/ }).click();
      await expect.poll(layoutProbe.held).toBe(1);
      await expect(page.getByRole("button", { name: "新建终端", exact: true })).toBeDisabled();
      palette = await searchPalette(page, "新建终端");
      const pending = palette.getByRole("option", { name: /^新建终端/ });
      await expect(pending).toHaveAttribute("aria-disabled", "true");
      await expect(pending).toContainText("正在保存布局改动");
      await palette.getByRole("combobox").press("Escape");
    } finally {
      await layoutProbe.release();
    }
    await expect(createdTab).toHaveCount(0);
    const retained = JSON.parse(core("get", made.address, "--json"));
    expect(retained).toMatchObject({ state: "live", pid: facts.pid });

    // 动作（SIGO-197）：新建 Space 不再开对话框，直接建 Space、首个标签和 shell 并进入；名称按目录自动生成。
    palette = await searchPalette(page, "新建 Space");
    await palette.getByRole("option", { name: /^新建 Space/ }).click();
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toBeVisible({
      timeout: 20_000,
    });
    await expect(sidebar.getByRole("button", { name: basename(root) })).toBeVisible({
      timeout: 20_000,
    });
    await page.locator('[data-slot="space-breadcrumb"]').dblclick();
    const name = page.getByLabel("Space 名称");
    await name.fill("Palette Made");
    await name.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
    await expect(name).toBeVisible();
    await name.press("Enter");
    await expect(sidebar.getByRole("button", { name: "Palette Made" })).toBeVisible({
      timeout: 20_000,
    });
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-palette-space.png"),
    });

    // 动作：设置进入 Web 设置壳。
    palette = await searchPalette(page, "设置");
    await palette.getByRole("option", { name: /^设置/ }).click();
    await expect(page.getByRole("navigation", { name: "设置" })).toBeVisible({ timeout: 20_000 });
    console.log("浏览器命令面板", { agent, shell, url: page.url() });
  } finally {
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

// SIGO-231：深链、键盘往返、缺少 Space 的原因和 Web 打印归宿。
test("本机页面键盘访问快捷键设置和命令面板", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-keyboard-settings-");
  const socket = join(root, "hc.sock");
  const { start, stop } = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  try {
    start();
    started = true;
    await writeSpaces(socket, []);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    const url = new URL(local.href);
    url.searchParams.set("settings", "keyboard");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript({
      path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    });
    await page.goto(url.href);
    const settings = page.getByRole("dialog", { name: "设置" });
    const heading = settings.getByRole("heading", { name: "快捷键", exact: true });
    await expect
      .poll(async () => ({
        route: new URL(page.url()).searchParams.get("settings"),
        heading: await heading.isVisible(),
      }))
      .toEqual({ route: "keyboard", heading: true });
    const search = settings.getByRole("searchbox", { name: "搜索动作、按键或作用域" });
    await search.fill(process.platform === "darwin" ? "⌘D 终端输入" : "Ctrl+Shift+O 终端输入");
    await expect(settings.getByRole("list", { name: "应用动作" })).toContainText("向右拆分");
    await search.fill("快捷键设置");
    const row = settings.getByRole("listitem").filter({ hasText: "快捷键设置" });
    await expect(row).toContainText("未绑定");
    await expect(row).not.toContainText("当前不可用");
    await search.press("Enter");
    await expect(settings).toBeVisible();
    await search.press("Escape");
    await expect(settings).toBeHidden();
    expect(new URL(page.url()).searchParams.has("settings")).toBe(false);

    const trigger = page.getByRole("toolbar", { name: "工作台命令" }).getByRole("button");
    await expect(trigger).toBeFocused();
    const printing = await trigger.evaluate((element) =>
      [false, true].flatMap((metaKey) =>
        [false, true].map((shiftKey) =>
          element.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: shiftKey ? "P" : "p",
              code: "KeyP",
              metaKey,
              ctrlKey: !metaKey,
              shiftKey,
              bubbles: true,
              cancelable: true,
            }),
          ),
        ),
      ),
    );
    expect(printing).toEqual([true, true, true, true]);
    await expect(paletteOf(page)).toBeHidden();

    await trigger.press("Enter");
    const palette = paletteOf(page);
    const query = palette.getByRole("combobox");
    await expect(query).toBeFocused();
    await expect(palette.getByRole("button", { name: "快捷键设置" })).toBeVisible();
    await query.fill("新建终端");
    const unavailable = palette.getByRole("option", { name: /^新建终端/ });
    await expect(unavailable).toHaveAttribute("aria-disabled", "true");
    await expect(unavailable).toContainText("没有当前 Space");
    await query.fill("快捷键设置");
    await query.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
    await expect(palette).toBeVisible();
    await query.press("Enter");
    await expect(heading).toBeVisible();
    expect(new URL(page.url()).searchParams.get("settings")).toBe("keyboard");

    const evidence = process.env.SIGO_EVIDENCE_DIR;
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveClass(
        colorScheme === "dark" ? /dark/ : /^(?!.*dark)/,
      );
      await expectModalAxe(page, '[role="dialog"][data-state="open"]');
      if (evidence)
        await page.screenshot({ path: join(evidence, `keyboard-settings-${colorScheme}.png`) });
      await settings.getByRole("button", { name: "打开命令面板" }).press("Enter");
      await expect(query).toBeFocused();
      await expect(settings).toBeHidden();
      await expectModalAxe(page, "[data-command-palette]");
      if (evidence)
        await page.screenshot({ path: join(evidence, `keyboard-palette-${colorScheme}.png`) });
      await query.fill("快捷键设置");
      await expect(palette.getByRole("option", { name: /^快捷键设置/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await query.press("Enter");
      await expect(heading).toBeVisible();
    }
    await settings.getByRole("button", { name: "关闭设置" }).press("Enter");
    await expect(trigger).toBeFocused();

    await page.getByRole("button", { name: "收起侧栏" }).click();
    const collapsedTrigger = page.getByRole("button", { name: "打开命令面板" });
    await collapsedTrigger.press("Enter");
    await expect(query).toBeFocused();
    await query.press("Escape");
    await expect(collapsedTrigger).toBeFocused();

    await page.route("**/api/terminals", (route) =>
      route.fulfill({ status: 403, json: { error: "local_unauthorized" } }),
    );
    await page.goto(url.href);
    await expect(page.getByText("需要重新打开本机工作台")).toBeAttached();
    await expect(settings.getByRole("button", { name: "打开命令面板" })).toBeDisabled();
    await expect(settings).toContainText("这台电脑的终端目录尚不可用");
    expect(new URL(page.url()).searchParams.get("settings")).toBe("keyboard");
  } finally {
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

// SIGO-231：另一端在退场期间移除标签时，延迟动作不能改到替补标签。
test("退场期间共享布局切换标签会取消重命名并归还焦点", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-palette-target-");
  const socket = join(root, "hc.sock");
  const { start, stop } = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  try {
    const { agent, shell } = start();
    started = true;
    const initial = space("sp-target", "Target Space", shell, "原标签");
    const next = space("sp-replacement", "Replacement", agent, "替补标签");
    await writeSpaces(socket, [{ ...initial, tabs: [...initial.tabs, ...next.tabs] }]);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(local.href);
    await expect(page.getByRole("tab", { name: "原标签" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const trigger = page.getByRole("button", { name: "跳转到终端或 Space" });
    await trigger.press("Enter");

    const dialog = paletteOf(page);
    await dialog.getByRole("combobox").fill("重命名标签");
    const departing = page.locator("[data-command-palette]");
    // 只为给另端请求留确定的退场窗口，仍使用应用自己的退场动画。
    await departing.evaluate((element) => {
      element.style.animationDuration = "1200ms";
    });
    await dialog.getByRole("option", { name: /^重命名标签/ }).click();
    await expect(departing).toHaveAttribute("data-state", "closed");

    // 模拟同一隔离 core 的另一个客户端直接更新共享布局。
    await writeSpaces(socket, [{ ...initial, tabs: next.tabs }]);
    await expect(page.getByRole("tab", { name: "替补标签", includeHidden: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(departing).toHaveAttribute("data-state", "closed");
    await expect(departing).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(page.getByLabel("标签名称")).toHaveCount(0);
  } finally {
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

async function expectModalAxe(page: Page, selector: string) {
  const violations = await page.evaluate(async (target) => {
    const { axe } = window as typeof window & {
      axe: { run(context: string, options: unknown): Promise<{ violations: unknown[] }> };
    };
    const { violations } = await axe.run(target, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return violations;
  }, selector);
  expect(violations).toEqual([]);
}

test("桌面：用平台组合键打开命令面板并将焦点还给终端 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);
  const apple = process.platform === "darwin";
  const primary: Modifier = apple ? "meta" : "control";
  const paletteModifiers: Modifier[] = [primary, "shift"];
  const root = mkdtempSync("/tmp/sigo-palette-desk-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  const { start, report, stop } = isolatedCore(root, socket);
  let started = false;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    const { agent, shell } = start();
    started = true;
    report(agent, "b");
    await writeSpaces(socket, [
      space("sp-palette", "Palette Space", shell),
      space("sp-probe", "Probe Space", agent),
    ]);
    app = await launchDesktop(root);
    const page = await app.firstWindow({ timeout: 10_000 });
    const sidebar = page.getByRole("complementary", { name: "侧栏" });
    await expect(sidebar.getByRole("button", { name: "跳转到终端或 Space" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(sidebar.locator(`[data-inbox-entry*='"${agent}"']`)).toBeVisible({
      timeout: 20_000,
    });

    const searchButton = sidebar.getByRole("button", { name: "跳转到终端或 Space" });
    await searchButton.focus();
    await nativeKey(app, "F8");
    await expect(searchButton).toBeFocused();
    await expect
      .poll(() =>
        app!.evaluate(({ BrowserWindow, Menu }) => ({
          focused: BrowserWindow.getFocusedWindow() !== null,
          enabled: Menu.getApplicationMenu()?.getMenuItemById("keyboard-settings")?.enabled,
        })),
      )
      .toEqual({ focused: true, enabled: true });
    await page.evaluate(() => {
      const host: unknown = Reflect.get(window, "desktopWorkbench");
      if (!host || typeof host !== "object" || !("shortcuts" in host))
        throw new Error("缺少桌面快捷键桥");
      const { shortcuts } = host;
      if (
        !shortcuts ||
        typeof shortcuts !== "object" ||
        !("onCommand" in shortcuts) ||
        typeof shortcuts.onCommand !== "function"
      )
        throw new Error("缺少原生菜单命令订阅");
      shortcuts.onCommand((command: unknown) => {
        if (typeof command !== "object" || command === null || !("action" in command)) return;
        if (command.action !== "keyboard-settings") return;
        const data = document.documentElement.dataset;
        data.keyboardMenuDispatches = String(Number(data.keyboardMenuDispatches ?? 0) + 1);
      });
    });
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("keyboard-settings")?.click(),
    );
    await expect(page.locator("html")).toHaveAttribute("data-keyboard-menu-dispatches", "1");
    const keyboardSettings = page.getByRole("dialog", { name: "设置" });
    await expect(keyboardSettings.getByRole("heading", { name: "快捷键" })).toBeVisible();
    await expect(keyboardSettings).toContainText("由系统管理");
    await keyboardSettings.getByRole("button", { name: "关闭设置" }).click();
    await expect(keyboardSettings).toBeHidden();

    // 同一组合打开与收起，收起后把焦点交还给终端。
    const terminalOutput = page.getByRole("region", { name: "终端画面" }).first();
    await terminalOutput.focus();
    await nativeKey(app, "K", [primary]);
    await expect(paletteOf(page)).toBeHidden();
    await nativeKey(app, "P", paletteModifiers);
    let palette = paletteOf(page);
    await expect(palette).toBeVisible();
    await nativeKey(app, "P", paletteModifiers, 1);
    await expect(palette).toBeHidden();
    await expect(terminalOutput).toBeFocused();

    // 在真实退场动效内重开，晚到的关闭回调不能清掉新面板的回焦记录。
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await nativeKey(app, "P", paletteModifiers);
    await expect(palette.getByRole("combobox")).toBeFocused();
    await nativeKey(app, "P", paletteModifiers);
    await expect(page.locator("[data-command-palette]")).toHaveAttribute("data-state", "closed");
    await nativeKey(app, "P", paletteModifiers);
    await expect(palette.getByRole("combobox")).toBeFocused();
    await nativeKey(app, "P", paletteModifiers);
    await expect(terminalOutput).toBeFocused();
    await page.emulateMedia({ reducedMotion: "reduce" });

    await nativeKey(app, "P", paletteModifiers);
    await expect(palette).toBeVisible();
    await expect(palette.getByRole("option", { name: /新建终端/ })).toContainText(
      apple ? "⌘T" : "Ctrl+Shift+T",
    );
    await expect(palette.getByRole("option", { name: /^添加手机/ })).toBeVisible();
    await palette.getByPlaceholder("搜索终端、Space 或命令").fill("palette-agent");
    await palette.getByRole("option", { name: /^palette-agent/ }).click();
    // 布局里有它：就地切到它所在的 Space 与窗格（SIGO-298），不进单终端页。
    const focusedCard = page.locator('[data-slot="pane-card"][data-focused="true"]:visible');
    await expect(page).toHaveURL(/space=sp-probe/, { timeout: 20_000 });
    await expect(focusedCard).toContainText("palette-agent");
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop-palette-terminal.png"),
    });
    expect(page.url()).not.toContain("/terminals/");
    await page.goBack();
    await expect(page.getByRole("region", { name: "标签栏" })).toContainText("Palette Space");

    // 点搜索框打开；普通 terminal 和 Space 都能搜到。palette-shell 就在当前 Space：焦点落到它的窗格。
    palette = await searchPalette(page, "palette-shell");
    await palette.getByRole("option", { name: /^palette-shell/ }).click();
    await expect(focusedCard).toContainText("palette-shell", { timeout: 20_000 });
    expect(page.url()).not.toContain("/terminals/");
    await expect(page.getByRole("region", { name: "标签栏" })).toContainText("Palette Space");

    palette = await searchPalette(page, "Palette Space");
    await palette.getByRole("option", { name: /^Palette Space / }).click();
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText("Palette Space", {
      timeout: 20_000,
    });
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop-palette-space.png"),
    });

    // 动作：添加手机（未登录时提示先登录）和设置。
    palette = await searchPalette(page, "添加手机");
    await palette.getByRole("option", { name: /^添加手机/ }).click();
    const addPhone = page.getByRole("dialog", { name: "添加手机" });
    await expect(addPhone).toContainText("先登录账号");
    await addPhone.getByRole("button", { name: "关闭" }).click();
    await expect(addPhone).toHaveCount(0);

    palette = await searchPalette(page, "设置");
    await palette.getByRole("option", { name: /^设置/ }).click();
    await expect(page.getByRole("region", { name: "本机 core" })).toContainText(
      "已连上本机 herdr-core",
      { timeout: 20_000 },
    );
    console.log("桌面命令面板", { agent, shell, url: page.url() });
  } finally {
    try {
      await app?.close();
    } finally {
      try {
        if (started) stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("真实 core：新建 Space 的同源回复丢失后显示错误且不自动重发", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-space-lost-reply-");
  const socket = join(root, "hc.sock");
  const { core, start, stop } = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  const output = process.env.SIGO_EVIDENCE_DIR ?? root;
  mkdirSync(output, { recursive: true });
  const records: {
    path: string;
    body: unknown;
    status?: number;
    receipt?: unknown;
    injected: boolean;
  }[] = [];
  const list = () =>
    (JSON.parse(core("ls", "--all", "--json")) as { terminals: { address: string }[] }).terminals
      .map(({ address }) => address)
      .sort();
  const get = (address: string) =>
    JSON.parse(core("get", address, "--json")) as { pid: number; state: string };
  try {
    const { shell } = start();
    started = true;
    await writeSpaces(socket, [space("sp-lost-reply", "原 Space", shell)]);
    const before = {
      addresses: list(),
      shell: get(shell),
      document: (await layoutRpc(socket, "doc.get")).result,
    };
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.goto(local.href);
    const sidebar = page.getByRole("complementary", { name: "侧栏" });
    const create = sidebar.getByRole("button", { name: "在这台机器新建 Space" });
    await expect(create).toBeVisible();
    let injected = false;
    await page.route("**/api/layout/edit", async (route) => {
      const raw = route.request().postData() ?? "";
      const parsed = JSON.parse(raw) as { coreId?: unknown; version?: unknown; intent?: unknown };
      const intent = parsed.intent;
      const match =
        !!intent &&
        typeof intent === "object" &&
        "kind" in intent &&
        intent.kind === "create-terminal";
      if (!match) return route.continue();
      const record: (typeof records)[number] = {
        path: "/api/layout/edit",
        body: { coreId: parsed.coreId, version: parsed.version, intent },
        injected: false,
      };
      records.push(record);
      writeFileSync(join(output, "web-route-events.json"), JSON.stringify(records, null, 2));
      if (injected) return route.fulfill({ status: 403, json: { error: "control_denied" } });
      injected = true;
      const response = await route.fetch();
      record.status = response.status();
      record.receipt = await response.json();
      record.injected = true;
      writeFileSync(join(output, "web-route-events.json"), JSON.stringify(records, null, 2));
      // 服务端真实完成后，仅丢弃这条交付给页面的回复。
      await route.abort("failed");
    });
    await create.click();
    await expect.poll(() => records.filter((record) => record.injected).length).toBe(1);
    // 在原产品断言前写证据，即使提示缺失也保留请求、服务端回执和真实 core 样本。
    const afterAddresses = list();
    const added = afterAddresses.filter((address) => !before.addresses.includes(address));
    const after = {
      addresses: afterAddresses,
      added: added.map((address) => ({ address, ...get(address) })),
      shell: get(shell),
      document: (await layoutRpc(socket, "doc.get")).result,
    };
    writeFileSync(
      join(output, "web-lost-reply-snapshot.json"),
      JSON.stringify({ before, after, records }, null, 2),
    );
    expect(records[0]).toMatchObject({ status: 200, injected: true });
    expect(added).toHaveLength(1);
    expect(after.shell.pid).toBe(before.shell.pid);
    await expect(page.getByText("无法确认是否已创建 Space，请先检查侧栏。")).toBeVisible();
    await page.waitForTimeout(2_000);
    expect(records).toHaveLength(1);
    expect(list()).toEqual(afterAddresses);
    if (!added[0]) throw new Error("新终端地址缺失");
    expect(get(added[0]).pid).toBe(after.added[0]?.pid);
    await page.locator("[data-sonner-toast]").getByRole("button", { name: "Close toast" }).click();
    await create.click();
    await expect.poll(() => records.length).toBe(2);
    await expect(page.getByText("无法确认是否已创建 Space，请先检查侧栏。")).toBeVisible();
    await expect(page.getByText("没有创建 Space：这台电脑没有允许创建终端。")).toHaveCount(0);
    const firstIntent = (records[0]?.body as { intent: { id: string } }).intent;
    const secondIntent = (records[1]?.body as { intent: { id: string } }).intent;
    expect(secondIntent.id).toBe(firstIntent.id);
    expect(list()).toEqual(afterAddresses);
    expect(get(added[0]).pid).toBe(after.added[0]?.pid);
    console.log("真实 core 丢回复样本", JSON.stringify({ before, after, records }));
  } finally {
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("本机页面：明确拒绝新建 Space 时提示未创建且不启动终端", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-space-denied-");
  const socket = join(root, "hc.sock");
  const { core, start, stop } = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  let release: (() => void) | undefined;
  try {
    const { shell } = start();
    started = true;
    await writeSpaces(socket, [space("sp-denied", "原 Space", shell)]);
    const list = () =>
      (JSON.parse(core("ls", "--all", "--json")) as { terminals: { address: string }[] }).terminals
        .map(({ address }) => address)
        .sort();
    const before = list();
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.goto(local.href);
    let requests = 0;
    await page.route("**/api/layout/edit", async (route) => {
      const body = route.request().postData() ?? "";
      if (!body.includes('"create-terminal"')) return route.continue();
      requests += 1;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.fulfill({ status: 403, json: { error: "control_denied" } });
    });
    await page
      .getByRole("complementary", { name: "侧栏" })
      .getByRole("button", { name: "在这台机器新建 Space" })
      .click();
    await expect.poll(() => requests).toBe(1);
    await page.evaluate(() => {
      const original = Response.prototype.clone;
      Response.prototype.clone = function () {
        const copy = original.call(this);
        if (this.status === 403) {
          const read = copy.json.bind(copy);
          copy.json = async () => {
            Reflect.set(window, "spaceFailureWaiting", true);
            await new Promise<void>((resolve) =>
              Reflect.set(window, "releaseSpaceFailure", resolve),
            );
            return read();
          };
        }
        return copy;
      };
    });
    release?.();
    await expect
      .poll(() => page.evaluate(() => Reflect.get(window, "spaceFailureWaiting")))
      .toBe(true);
    await page
      .getByRole("complementary", { name: "侧栏" })
      .getByRole("button", { name: "在这台机器新建 Space" })
      .evaluate((button) => {
        if (button instanceof HTMLButtonElement) button.click();
      });
    expect(requests).toBe(1);
    await page
      .getByRole("region", { name: "标签栏" })
      .getByRole("button", { name: "新建终端" })
      .click();
    const dialog = page.getByRole("dialog", { name: "新建终端" });
    await expect(dialog).toBeVisible();
    await page.evaluate(() => {
      const done: unknown = Reflect.get(window, "releaseSpaceFailure");
      if (typeof done === "function") done();
    });
    await expect(page.getByText("没有创建 Space：这台电脑没有允许创建终端。")).toBeVisible();
    await page.locator("[data-sonner-toast]").getByRole("button", { name: "Close toast" }).click();
    await expect(dialog).toBeVisible();
    expect(requests).toBe(1);
    expect(list()).toEqual(before);
  } finally {
    release?.();
    await page
      .evaluate(() => {
        const done: unknown = Reflect.get(window, "releaseSpaceFailure");
        if (typeof done === "function") done();
      })
      .catch(() => undefined);
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});
