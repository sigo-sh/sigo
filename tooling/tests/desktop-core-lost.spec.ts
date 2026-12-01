import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { captureScreen, layoutRpc } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";

// G6b（SIGO-108）：本机 core 断开时，横幅压在调暗的最后一帧上（DeskStateCoreLost），按指数退避自动重连，
// 「查看连接日志」打开日志；core 恢复后横幅消失、窗格重新连上终端流。首次启动显示引导（DeskCoreMissing），
// 走完后再启动直接进工作台。core 是隔离的（临时 HOME/XDG、显式 socket），用例结束时停掉。

const hc = process.env.SIGO_TEST_HC;
// 账号服务不在本用例范围：给一个连不上的地址，桌面只在本机用。
const noService = new URL("http://127.0.0.1:9");

let root: string | undefined;
let app: ElectronApplication | undefined;
let coreRunning = false;

/** 隔离 core：socket 放在桌面本机扫描的 `$XDG_RUNTIME_DIR/herdr-core` 下。 */
function isolatedCore(directory: string) {
  const socket = join(directory, "herdr-core", "default.sock");
  const home = join(directory, "core-home");
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    HC_SOCKET: socket,
    XDG_RUNTIME_DIR: home,
    XDG_CONFIG_HOME: home,
    XDG_STATE_HOME: home,
    XDG_DATA_HOME: home,
    XDG_CACHE_HOME: home,
  };
  const run = (...args: string[]) =>
    execFileSync(hc!, args, { env, cwd: home, encoding: "utf8", timeout: 15_000 });
  let pid: number | undefined;
  let frozen = false;
  return {
    socket,
    start() {
      mkdirSync(join(directory, "herdr-core"), { recursive: true, mode: 0o700 });
      mkdirSync(home, { recursive: true, mode: 0o700 });
      run("server", "start");
      coreRunning = true;
    },
    stop() {
      if (!coreRunning) return;
      if (frozen) this.thaw();
      run("server", "stop");
      coreRunning = false;
    },
    /** 冻住 core 进程（SIGSTOP）：socket 还在、终端程序还活着，但 core 不再响应，读目录 3 秒超时。 */
    freeze() {
      pid = (JSON.parse(run("server", "status", "--json")) as { pid: number }).pid;
      process.kill(pid, "SIGSTOP");
      frozen = true;
    },
    thaw() {
      if (pid) process.kill(pid, "SIGCONT");
      frozen = false;
    },
    /** 起一个先打印固定文字、再把输入原样回显的终端，返回地址。 */
    terminal(name: string, text: string) {
      const reply = run(
        "run",
        "--bg",
        "--no-parent",
        "--no-notify",
        "--name",
        name,
        "/bin/sh",
        "-c",
        `printf '%s\\n' '${text}'; exec cat`,
      );
      return (JSON.parse(reply) as { address: string }).address;
    },
    run,
  };
}

/** 布局里放一个 Space、一个窗格显示给定终端。 */
async function writeLayout(socket: string, address: string) {
  const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
  const value = {
    spaces: [
      {
        id: "sp-lost",
        name: "lost",
        folder: "",
        tabs: [
          {
            id: "tb-lost",
            name: "Main",
            root: { id: "p-lost", type: "block", content: { terminal: address } },
          },
        ],
      },
    ],
  };
  const reply = await layoutRpc(socket, "doc.set", { version, value });
  expect(reply.result).toEqual({ version: version + 1 });
}

let stopCore: (() => void) | undefined;

test.afterEach(async () => {
  try {
    await app?.close();
  } finally {
    try {
      stopCore?.();
    } finally {
      if (root) rmSync(root, { recursive: true, force: true });
      app = undefined;
      root = undefined;
      stopCore = undefined;
    }
  }
});

const evidence = (name: string) => join(process.env.SIGO_EVIDENCE_DIR ?? root!, name);

async function opacity(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => getComputedStyle(element).opacity);
}

test("桌面本机 core 断开：横幅盖在调暗的最后一帧上，倒计时重连，恢复后横幅消失 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);
  root = mkdtempSync("/tmp/sigo-core-lost-");
  const core = isolatedCore(root);
  stopCore = () => core.stop();
  core.start();
  const address = core.terminal("lost-probe", "SIGO LAST FRAME");
  await writeLayout(core.socket, address);

  app = await launchDesktop(root, noService);
  const page = await app.firstWindow({ timeout: 10_000 });
  await page.setViewportSize({ width: 1440, height: 900 });
  // 读画面的钩子在页面载入前装上，重载一次让它生效。
  const screen = await captureScreen(page);
  await page.reload();
  const pane = page.locator('[data-slot="pane-card"]');
  await expect(pane).toHaveCount(1, { timeout: 20_000 });
  await expect.poll(() => screen(pane.locator("canvas")), { timeout: 20_000 }).toContain("FRAME");
  expect(await opacity(page, ".workspace-tree")).toBe("1");

  // core 不响应：横幅出现在主区顶部，写明哪个 socket 没响应，倒计时自动重连；窗格和最后一帧还在，调暗。
  core.freeze();
  const lost = page.getByRole("region", { name: "连不上本机 core" });
  await expect(lost).toBeVisible({ timeout: 20_000 });
  await expect(lost.getByRole("alert")).toContainText(`${core.socket} 没有响应`, {
    timeout: 10_000,
  });
  await expect
    .poll(() =>
      app!.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("new-space")?.enabled),
    )
    .toBe(false);
  const sidebarButton = page.getByRole("button", { name: "跳转到终端或 Space" });
  await sidebarButton.focus();
  await sidebarButton.evaluate((element) =>
    element.addEventListener("keydown", (event) => {
      if (event instanceof KeyboardEvent && event.key.toLowerCase() === "n")
        element.setAttribute("data-new-space-delivered", "true");
    }),
  );
  await nativeKey(app, "N", process.platform === "darwin" ? ["meta"] : ["control", "shift"]);
  await expect(sidebarButton).toHaveAttribute("data-new-space-delivered", "true");
  await expect(lost).toContainText("下面是断开前的画面，不能输入。");
  await expect(lost).toContainText(/已重试 \d+ 次，下次 \d+ 秒后/, { timeout: 15_000 });
  await expect(pane).toHaveCount(1);
  await expect(pane.locator("canvas")).toBeVisible();
  expect(await screen(pane.locator("canvas"))).toContain("FRAME");
  expect(await opacity(page, ".workspace-tree")).toBe("0.45");
  // 侧栏和底栏照常可用：横幅只盖主区，侧栏不调暗。
  await expect(page.getByLabel("底栏").getByRole("link", { name: "设置" })).toBeVisible();
  expect(await opacity(page, ".workbench-sidebar")).toBe("1");
  await page.screenshot({ path: evidence("desktop-core-lost.png") });

  // 退避：重试次数随时间增加（1 → 2 → 4 秒，每次读目录另有 3 秒超时）。
  const retries = async () => Number((await lost.textContent())?.match(/已重试 (\d+) 次/)?.[1]);
  const first = await retries();
  await expect.poll(retries, { timeout: 30_000 }).toBeGreaterThan(first);

  // 「查看连接日志」：对话框列出这次启动以来的记录，最新一条是这个 socket 连不上，最早一条是连上。
  await page.getByRole("button", { name: "查看连接日志" }).click();
  const log = page.getByRole("dialog", { name: "连接日志" });
  const entries = log.getByRole("list", { name: "连接记录" }).getByRole("listitem");
  await expect(entries.first()).toContainText("连不上");
  await expect(entries.first()).toContainText(core.socket);
  await expect(entries.last()).toContainText("已连上");
  await expect(entries.last()).toContainText(core.socket);
  await page.screenshot({ path: evidence("desktop-core-log.png") });
  await log.getByRole("button", { name: "Close" }).click();
  await expect(log).toHaveCount(0);

  // core 恢复：不用点按钮，退避重连读到目录后横幅消失、窗格不再调暗，窗格重新连上同一个终端的流：
  // 恢复后发的输入回显到画面上。
  core.thaw();
  await expect(lost).toHaveCount(0, { timeout: 40_000 });
  expect(await opacity(page, ".workspace-tree")).toBe("1");
  await expect.poll(() => screen(pane.locator("canvas")), { timeout: 20_000 }).toContain("FRAME");
  core.run("send", address, "SIGO BACK AGAIN");
  await expect.poll(() => screen(pane.locator("canvas")), { timeout: 20_000 }).toContain("AGAIN");
  await page.screenshot({ path: evidence("desktop-core-recovered.png") });
});

test("桌面首次启动显示引导，走完后再启动直接进工作台 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(90_000);
  root = mkdtempSync("/tmp/sigo-welcome-");
  const core = isolatedCore(root);
  stopCore = () => core.stop();
  core.start();
  core.terminal("welcome-probe", "SIGO WELCOME");

  app = await launchDesktop(root, noService, { firstLaunch: true });
  let page = await app.firstWindow({ timeout: 10_000 });
  await page.setViewportSize({ width: 1440, height: 900 });
  const welcome = page.getByRole("main", { name: "欢迎使用 Sigo" });
  await expect(welcome).toBeVisible({ timeout: 20_000 });
  // 第 1 步：已连上本机 core，带「更改」；第 2 步：登录（账号服务连不上时可以先只在本机用）。
  await expect(welcome.getByRole("region", { name: "本机 core" })).toContainText(
    "已连上本机 herdr-core",
  );
  await expect(
    welcome.getByRole("region", { name: "本机 core" }).getByRole("button", { name: "更改" }),
  ).toBeVisible();
  await expect(welcome.getByRole("listitem", { name: "登录" })).toBeVisible();
  // 引导期间不显示工作台。
  await expect(page.getByRole("complementary", { name: "侧栏" })).toHaveCount(0);
  await page.screenshot({ path: evidence("desktop-welcome.png") });

  await welcome.getByRole("button", { name: "暂不登录，只在这台电脑上用" }).click();
  await expect(page.getByRole("link", { name: "welcome-probe", exact: true })).toBeVisible();
  await expect(welcome).toHaveCount(0);
  // 完成标记在环境状态目录：本机浏览器打开本机页面也不再出现引导。
  expect(existsSync(join(root, "state", "onboarding.json"))).toBe(true);

  // 再启动：直接进工作台，不再出现引导；改 core 在设置页「通用」。
  await app.close();
  app = await launchDesktop(root, noService, { firstLaunch: true });
  page = await app.firstWindow({ timeout: 10_000 });
  await expect(page.getByRole("link", { name: "welcome-probe", exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("main", { name: "欢迎使用 Sigo" })).toHaveCount(0);
  await page.getByLabel("底栏").getByRole("link", { name: "设置" }).click();
  await expect(page.getByRole("region", { name: "本机 core" })).toContainText(
    "已连上本机 herdr-core",
  );
});
