import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { _electron, expect, test, type Page } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { skipOnboarding } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// F3（SIGO-106）：侧栏搜索框和 ⌘K 打开命令面板；能搜普通 live 终端、上报过 agent 状态的终端和 Space，
// 动作（新建终端、新建 Space、设置、添加手机）能执行；Web 上 ⌘T 留给浏览器，新建终端走 ⌘K 动作。
// 期望值来自独立来源：终端名和地址由 hc 启动时给出，Space 直接写 core 的 herdr-app 布局文档。
// Web 经中继跑一遍；桌面直连本机 core，快捷键走 nativeKey（主进程 before-input-event）。

const hc = process.env.SIGO_TEST_HC;
const desktopDir = new URL("../../apps/desktop/", import.meta.url).pathname;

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

function space(id: string, name: string, terminal: string) {
  return {
    id,
    name,
    folder: "",
    tabs: [
      {
        id: `tb-${id}`,
        name: "Main",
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

test("Web：⌘K 命令面板搜终端、Space 并执行动作", async ({ page, browser }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(180_000);
  const root = mkdtempSync("/tmp/sigo-palette-web-");
  const socket = join(root, "hc.sock");
  const { core, start, report, stop } = isolatedCore(root, socket);
  let linked: LinkedEnvironment | undefined;
  let started = false;
  try {
    const { agent, shell } = start();
    started = true;
    report(agent, "b");
    await writeSpaces(socket, [space("sp-palette", "Palette Space", shell)]);
    linked = await startLinkedEnvironment({ browser, root, coreSocket: socket });
    await linked.signIn(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);
    const sidebar = page.getByRole("complementary", { name: "侧栏" });
    await expect(sidebar.getByRole("button", { name: "跳转到终端或 Space" })).toBeVisible({
      timeout: 20_000,
    });
    // Inbox 的已上报终端和布局里的普通终端都等在侧栏。
    await expect(sidebar.locator(`[data-inbox-entry*='"${agent}"']`)).toBeVisible({
      timeout: 20_000,
    });

    // 点搜索框打开；新建终端列出但不写 ⌘T（Web 上留给浏览器），Web 没有「添加手机」。
    let palette = await openPalette(page);
    await expect(palette.getByRole("option", { name: "新建终端" })).toHaveText("新建终端");
    await expect(palette.getByRole("option", { name: "添加手机" })).toHaveCount(0);
    await expect(palette.getByRole("option", { name: "设置" })).toBeVisible();

    // 普通 live 终端：搜名字、选中打开。
    await palette.getByPlaceholder("搜索终端、Space 或命令").fill("palette-shell");
    await palette.getByRole("option", { name: /palette-shell/ }).click();
    await expect(page.getByRole("region", { name: "Terminal output" })).toBeVisible({
      timeout: 20_000,
    });
    expect(page.url()).toContain("terminal=");
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-palette-terminal.png"),
    });
    await page.goBack();
    await expect(sidebar.getByRole("button", { name: "跳转到终端或 Space" })).toBeVisible();

    // 终端有焦点时 ⌘K 也打开（Web 在 capture 阶段拦下）。
    await page.getByRole("region", { name: "Terminal output" }).first().focus();
    await page.keyboard.press("Meta+k");
    palette = paletteOf(page);
    await expect(palette).toBeVisible();
    // 上报过 agent 状态的终端（Inbox 条目）也能搜到。
    await palette.getByPlaceholder("搜索终端、Space 或命令").fill("palette-agent");
    await palette.getByRole("option", { name: /palette-agent/ }).click();
    await expect(page.getByRole("region", { name: "Terminal output" })).toBeVisible({
      timeout: 20_000,
    });
    await page.goBack();
    await expect(sidebar.getByRole("button", { name: "跳转到终端或 Space" })).toBeVisible();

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
    await palette.getByRole("option", { name: "新建终端" }).click();
    await expect(newTerminal).toBeVisible();
    await expect(newTerminal.getByRole("button", { name: "在哪里" })).toContainText(
      "Palette Space",
    );
    await newTerminal.getByRole("radio", { name: /shell/ }).click();
    await newTerminal.getByLabel("任务名").fill("网页任务");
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
      labels: { "sigo.space": "sp-palette", "sigo.name": "网页任务" },
    });
    expect(facts.argv.slice(1)).toEqual(["-l"]);
    expect(facts.pid).toBeGreaterThan(0);
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-new-terminal.png"),
    });

    // 动作：新建 Space 打开对话框并写进布局。
    palette = await searchPalette(page, "新建 Space");
    await palette.getByRole("option", { name: "新建 Space" }).click();
    const createSpace = page.getByRole("dialog", { name: "新建 Space" });
    await expect(createSpace).toBeVisible();
    await createSpace.getByLabel("名称").fill("Palette Made");
    await createSpace.getByRole("button", { name: "新建" }).click();
    await expect(createSpace).toHaveCount(0);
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
    console.log("Web 命令面板", { agent, shell, url: page.url() });
  } finally {
    try {
      await linked?.dispose();
    } finally {
      try {
        if (started) stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("桌面：侧栏搜索框和终端有焦点时的 ⌘K 打开命令面板", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-palette-desk-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  const { start, report, stop } = isolatedCore(root, socket);
  let started = false;
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
  try {
    const { agent, shell } = start();
    started = true;
    report(agent, "b");
    await writeSpaces(socket, [space("sp-palette", "Palette Space", shell)]);
    // 只验工作台：首次启动引导记为已走完（引导由 desktop-core-lost.spec 验）。
    skipOnboarding(root);
    app = await _electron.launch({
      executablePath: execFileSync(process.execPath, ["-p", 'require("electron")'], {
        cwd: desktopDir,
        encoding: "utf8",
      }).trim(),
      args: [desktopDir, `--user-data-dir=${join(root, "desktop")}`],
      env: {
        HOME: root,
        PATH: process.env.PATH ?? "",
        XDG_RUNTIME_DIR: root,
        XDG_CONFIG_HOME: root,
        XDG_STATE_HOME: root,
        XDG_DATA_HOME: root,
        XDG_CACHE_HOME: root,
        SIGO_STATE_DIR: join(root, "state"),
        SIGO_RELAY_ORIGIN: "https://127.0.0.1:1",
        NODE_USE_ENV_PROXY: "1",
        HTTP_PROXY: "http://127.0.0.1:1",
      },
      timeout: 10_000,
    });
    const page = await app.firstWindow({ timeout: 10_000 });
    const sidebar = page.getByRole("complementary", { name: "侧栏" });
    await expect(sidebar.getByRole("button", { name: "跳转到终端或 Space" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(sidebar.locator(`[data-inbox-entry*='"${agent}"']`)).toBeVisible({
      timeout: 20_000,
    });

    // 终端有焦点时 ⌘K：主进程先截获，命令面板打开，按键不进终端。
    await page.getByRole("region", { name: "Terminal output" }).first().focus();
    await nativeKey(app, "K", ["meta"]);
    let palette = paletteOf(page);
    await expect(palette).toBeVisible();
    await expect(palette.getByRole("option", { name: /新建终端/ })).toContainText("⌘T");
    await expect(palette.getByRole("option", { name: "添加手机" })).toBeVisible();
    await palette.getByPlaceholder("搜索终端、Space 或命令").fill("palette-agent");
    await palette.getByRole("option", { name: /palette-agent/ }).click();
    await expect(page.getByRole("region", { name: "Terminal output" })).toBeVisible({
      timeout: 20_000,
    });
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop-palette-terminal.png"),
    });
    await page.goBack();
    await expect(sidebar.getByRole("button", { name: "跳转到终端或 Space" })).toBeVisible();

    // 点搜索框打开；普通 terminal 和 Space 都能搜到。
    palette = await searchPalette(page, "palette-shell");
    await palette.getByRole("option", { name: /palette-shell/ }).click();
    await expect(page.getByRole("region", { name: "Terminal output" })).toBeVisible({
      timeout: 20_000,
    });
    await page.goBack();
    await expect(sidebar.getByRole("button", { name: "跳转到终端或 Space" })).toBeVisible();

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
    await palette.getByRole("option", { name: "添加手机" }).click();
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
