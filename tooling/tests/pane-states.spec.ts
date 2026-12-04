import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { captureScreen, layoutRpc, startCore } from "./core-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { openTerminalScene } from "./scene-fixture.ts";

// G6a（SIGO-110）：窗格异常态（DeskStatePanes 画板）。
// - 进程已退出：探针在隔离的真实 core 里以代码 1 退出，窗格写出代码；「重新运行」后新进程的 pid 与旧的不同
//   （pid 读 `hc get`，独立于界面），布局里的窗格改放新终端（直接读 core 的 herdr-app 文档）。
//   本机页面（本机主人，ADR-0014）跑；桌面连同一个 Companion API，不再单独跑一遍。
// - 远端电脑失联：经中继打开电脑，停掉 Companion，窗格里的画面还在（xterm 画布上的文字）并调暗，底部写失联；
//   重启 Companion 后点「重试」恢复，画面重新连上同一程序。本机页面的 Companion 重启会轮换本机凭据
//   （要重新 `sigo open`），失联条只对经中继打开的电脑有意义，所以这条留在中继上。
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
  const pane = page.locator('[data-slot="pane-card"]');
  await expect(pane.locator('[data-slot="pane-grid"]')).toBeVisible({ timeout: 20_000 });
  await expect(pane.getByRole("button", { name: "Take control", exact: true })).toHaveCount(0);
  const before = core.facts(first);
  expect(before.state).toBe("live");

  core.fail(first);
  const bar = pane.locator('[data-slot="pane-exit"]');
  await expect(bar).toContainText(/^Process exited · code 1 · (just now|\d+ min ago)/, {
    timeout: 15_000,
  });
  expect(core.facts(first)).toMatchObject({ state: "finished", exit_code: 1 });
  // 退出后：标题栏换成退出图标，不再给控制胶囊，画面留着。
  await expect(pane.locator('[data-slot="pane-exited"]')).toBeVisible();
  await expect(pane.getByRole("button", { name: "Take control", exact: true })).toHaveCount(0);
  await expect(pane.locator("canvas")).toHaveCount(1);
  await page.screenshot({ path: join(evidence, "exited.png") });

  await bar.getByRole("button", { name: "Rerun" }).click();
  await expect.poll(() => paneTerminal(socket), { timeout: 15_000 }).not.toBe(first);
  const second = (await paneTerminal(socket))!;
  const after = core.facts(second);
  expect(after.state).toBe("live");
  expect(after.pid).not.toBe(before.pid);
  // 旧的已结束终端没有窗格再显示它：移出目录，重新运行不让目录累积。
  await expect.poll(() => core.addresses()).not.toContain(first);
  expect(core.addresses()).toContain(second);
  // 窗格接到新终端：退出条消失，恢复查看。
  await expect(bar).toHaveCount(0, { timeout: 15_000 });
  await expect(pane.locator("canvas")).toHaveCount(1, { timeout: 15_000 });
  return { first, second, pids: [before.pid, after.pid] };
}

test("local workbench: pane shows exit code 1 after program exits and Rerun starts a new process", async ({
  page,
}) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(150_000);
  const root = mkdtempSync("/tmp/sigo-pane-exit-");
  const socket = join(root, "hc.sock");
  const core = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  try {
    const first = core.start();
    started = true;
    await writeLayout(socket, first);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(local.href);
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;
    console.log("本机页面重新运行", await checkExit(page, core, socket, first, evidence));
  } finally {
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) core.stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("经中继：远端电脑失联时保留调暗的最后一帧，「重试」后恢复", async ({ page, browser }) => {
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
    await openTerminalScene(page, page.getByRole("link", { name: "lost-probe", exact: true }));
    const viewport = page.getByRole("region", { name: "Terminal screen" });
    const readScreen = () => screen(viewport.locator("canvas"));
    core.update("a");
    await expect.poll(readScreen).toContain("KEYS[61]");

    await linked.companion.stop();
    const bar = page.locator('[data-slot="pane-lost-bar"]');
    await expect(bar).toContainText(
      /(just went unreachable|unreachable for \d+ min) · this is the view from before it went offline; the agent keeps running/,
      {
        timeout: 30_000,
      },
    );
    // 最后一帧还在（画布上的文字没变），并调暗；断线提示和「重新连接终端」都不出现。
    await expect.poll(readScreen).toContain("KEYS[61]");
    await expect(viewport).toHaveAttribute("data-lost", "true");
    await expect(page.getByRole("button", { name: "Reconnect terminal" })).toHaveCount(0);
    await expect(page.getByText("Could not reach this computer")).toHaveCount(0);
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;
    await page.screenshot({ path: join(evidence, "computer-lost.png") });

    // 电脑没回来时点「重试」：仍是失联，画面仍在。
    await bar.getByRole("button", { name: "Retry" }).click();
    await expect(bar).toBeVisible();
    await expect.poll(readScreen).toContain("KEYS[61]");

    await linked.restartCompanion();
    core.update("b");
    await expect(async () => {
      if (await bar.isVisible()) await bar.getByRole("button", { name: "Retry" }).click();
      await expect(bar).toHaveCount(0, { timeout: 10_000 });
    }).toPass({ timeout: 45_000 });
    await expect(viewport).not.toHaveAttribute("data-lost");
    await expect(page.locator('[data-slot="pane-grid"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Take control", exact: true })).toHaveCount(0);
    await expect.poll(readScreen, { timeout: 20_000 }).toContain("KEYS[6162]");
  } finally {
    await linked?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
