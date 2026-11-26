import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { _electron, expect, test, type Page } from "@playwright/test";

import { captureScreen, layoutRpc, startCore } from "./core-fixture.ts";
import { skipOnboarding } from "./desktop-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// G6a（SIGO-110）：窗格异常态（DeskStatePanes 画板）。
// - 进程已退出：探针在隔离的真实 core 里以代码 1 退出，窗格写出代码；「重新运行」后新进程的 pid 与旧的不同
//   （pid 读 `hc get`，独立于界面），布局里的窗格改放新终端（直接读 core 的 herdr-app 文档）。
// - 远端电脑失联：停掉 Companion，窗格里的画面还在（xterm 画布上的文字）并调暗，底部写失联；
//   重启 Companion 后点「重试」恢复，画面重新连上同一程序。
// 接管提示在 control-holder.spec 里和接管流程一起验。

const hc = process.env.SIGO_TEST_HC;

const PROBE = String.raw`
import sys
print('probe ready', flush=True)
for line in sys.stdin:
    if line.strip() == 'q':
        print('probe failing', flush=True)
        sys.exit(1)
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
    start() {
      core("server", "start");
      const { address } = JSON.parse(
        core(
          "run",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--name",
          "exit-probe",
          "python3",
          "-u",
          join(root, "probe.py"),
        ),
      ) as { address: string };
      return address;
    },
    /** core 记的终端事实：状态、退出码、pid。 */
    facts(address: string) {
      return JSON.parse(core("get", address, "--json")) as {
        state: string;
        exit_code: number | null;
        pid: number;
      };
    },
    /** 目录里的终端地址，连已结束的一起。 */
    addresses() {
      const { terminals } = JSON.parse(core("ls", "--all", "--json")) as {
        terminals: { address: string }[];
      };
      return terminals.map(({ address }) => address);
    },
    fail(address: string) {
      core("keys", address, "q", "enter");
    },
    stop() {
      core("server", "stop");
    },
  };
}

type Core = ReturnType<typeof isolatedCore>;

async function writeLayout(socketPath: string, terminal: string) {
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  const value = {
    spaces: [
      {
        id: "sp-exit",
        name: "exit",
        folder: "",
        tabs: [
          {
            id: "tb-exit",
            name: "Main",
            root: {
              type: "row",
              id: "tb-exit",
              children: [{ id: "p-exit", type: "block", content: { terminal } }],
            },
          },
        ],
      },
    ],
  };
  const reply = await layoutRpc(socketPath, "doc.set", { version, value });
  expect(reply.result).toEqual({ version: version + 1 });
}

/** 布局里 p-exit 窗格现在放的终端。 */
async function paneTerminal(socketPath: string) {
  const { value } = (await layoutRpc(socketPath, "doc.get")).result as {
    value: { spaces: { tabs: { root: { children: { content: { terminal: string } }[] } }[] }[] };
  };
  return value.spaces[0]?.tabs[0]?.root.children[0]?.content.terminal;
}

/** Web 和桌面共用：看着探针以代码 1 退出，写出代码；「重新运行」拉起新进程，窗格接到新终端。 */
async function checkExit(page: Page, core: Core, socket: string, first: string, evidence: string) {
  const pane = page.locator('[data-slot="pane-frame"]');
  await expect(pane.getByRole("status")).toHaveText("只读", { timeout: 20_000 });
  const before = core.facts(first);
  expect(before.state).toBe("live");

  core.fail(first);
  const bar = pane.locator('[data-slot="pane-exit"]');
  await expect(bar).toContainText(/^进程已退出 · 代码 1 · (刚刚|\d+ 分钟前)/, { timeout: 15_000 });
  expect(core.facts(first)).toMatchObject({ state: "finished", exit_code: 1 });
  // 退出后：标题栏换成退出图标，不再给控制胶囊，画面留着。
  await expect(pane.locator('[data-slot="pane-exited"]')).toBeVisible();
  await expect(pane.getByRole("button", { name: "接管", exact: true })).toHaveCount(0);
  await expect(pane.locator("canvas")).toHaveCount(1);
  await page.screenshot({ path: join(evidence, "exited.png") });

  await bar.getByRole("button", { name: "重新运行" }).click();
  await expect.poll(() => paneTerminal(socket), { timeout: 15_000 }).not.toBe(first);
  const second = (await paneTerminal(socket))!;
  const after = core.facts(second);
  expect(after.state).toBe("live");
  expect(after.pid).not.toBe(before.pid);
  // 旧的已结束终端没有窗格再显示它：移出目录，重新运行不让目录累积。
  await expect.poll(() => core.addresses()).not.toContain(first);
  expect(core.addresses()).toContain(second);
  // 窗格接到新终端：退出条消失，胶囊回到「只读」。
  await expect(bar).toHaveCount(0, { timeout: 15_000 });
  await expect(pane.getByRole("status")).toHaveText("只读", { timeout: 15_000 });
  return { first, second, pids: [before.pid, after.pid] };
}

test("Web：程序以代码 1 退出后窗格写出代码，「重新运行」拉起新进程", async ({ page, browser }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(150_000);
  const root = mkdtempSync("/tmp/sigo-pane-exit-");
  const socket = join(root, "hc.sock");
  const core = isolatedCore(root, socket);
  let linked: LinkedEnvironment | undefined;
  let started = false;
  try {
    const first = core.start();
    started = true;
    await writeLayout(socket, first);
    linked = await startLinkedEnvironment({ browser, root, coreSocket: socket });
    await linked.signIn(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;
    console.log("Web 重新运行", await checkExit(page, core, socket, first, evidence));
  } finally {
    try {
      await linked?.dispose();
    } finally {
      try {
        if (started) core.stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("桌面：程序以代码 1 退出后窗格写出代码，「重新运行」拉起新进程", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-pane-exit-desk-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  const core = isolatedCore(root, socket);
  let started = false;
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
  try {
    const first = core.start();
    started = true;
    await writeLayout(socket, first);
    skipOnboarding(root);
    app = await _electron.launch({
      executablePath: execFileSync(process.execPath, ["-p", 'require("electron")'], {
        cwd: new URL("../../apps/desktop/", import.meta.url).pathname,
        encoding: "utf8",
      }).trim(),
      args: [
        new URL("../../apps/desktop/", import.meta.url).pathname,
        `--user-data-dir=${join(root, "desktop")}`,
      ],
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
    await page.setViewportSize({ width: 1280, height: 800 });
    const evidence = join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop");
    mkdirSync(evidence, { recursive: true });
    console.log("桌面重新运行", await checkExit(page, core, socket, first, evidence));
  } finally {
    try {
      await app?.close();
    } finally {
      try {
        if (started) core.stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("Web：远端电脑失联时保留调暗的最后一帧，「重试」后恢复", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const root = mkdtempSync("/tmp/sigo-pane-lost-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "lost-probe");
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const screen = await captureScreen(page);
    await linked.signIn(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);
    // 布局里还没有 Space：从侧栏打开探针，单个终端页同样适用失联条。
    await page.getByRole("link", { name: "lost-probe" }).click();
    core.update("a");
    await expect.poll(screen).toContain("KEYS[61]");
    const viewport = page.getByRole("region", { name: "Terminal output" });

    await linked.companion.stop();
    const bar = page.locator('[data-slot="pane-lost-bar"]');
    await expect(bar).toContainText(/(刚刚失联|失联 \d+ 分钟) · 这是失联前的画面，agent 照常在跑/, {
      timeout: 30_000,
    });
    // 最后一帧还在（画布上的文字没变），并调暗；断线提示和「重新连接终端」都不出现。
    await expect.poll(screen).toContain("KEYS[61]");
    await expect(viewport).toHaveAttribute("data-lost", "true");
    await expect(page.getByRole("button", { name: "重新连接终端" })).toHaveCount(0);
    await expect(page.getByText("Environment unavailable")).toHaveCount(0);
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;
    await page.screenshot({ path: join(evidence, "computer-lost.png") });

    // 电脑没回来时点「重试」：仍是失联，画面仍在。
    await bar.getByRole("button", { name: "重试" }).click();
    await expect(bar).toBeVisible();
    await expect.poll(screen).toContain("KEYS[61]");

    await linked.restartCompanion();
    core.update("b");
    await expect(async () => {
      if (await bar.isVisible()) await bar.getByRole("button", { name: "重试" }).click();
      await expect(bar).toHaveCount(0, { timeout: 10_000 });
    }).toPass({ timeout: 45_000 });
    await expect(viewport).not.toHaveAttribute("data-lost");
    await expect(page.getByRole("status")).toHaveText("只读", { timeout: 20_000 });
    await expect.poll(screen, { timeout: 20_000 }).toContain("KEYS[6162]");
  } finally {
    await linked?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
