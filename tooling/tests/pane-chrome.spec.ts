import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// G3（SIGO-104）：窗格标题栏（状态图标、标题、agent 名、列×行、控制胶囊）和等你回复条。
// 期望值来自独立来源：agent 名和状态由探针按 OSC 7501 上报，行列读 `hc get`，布局直接写进 core 的
// herdr-app 文档；「还有 N 个在等你」和侧栏角标对照。打本机页面（本机主人，ADR-0014）；桌面连同一个 Companion API，不再单独跑。

const hc = process.env.SIGO_TEST_HC;

const PROBE = String.raw`
import sys
def report(fields): print('\x1b]7501;' + fields + '\x1b\\', end='', flush=True)
for line in sys.stdin:
    command = line.strip()
    if command == 'a': report('state=blocked:app=claude:kind=question')
    elif command == 'b': report('state=blocked:kind=question')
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
  const run = (name: string) =>
    (
      JSON.parse(
        core(
          "run",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--name",
          name,
          "python3",
          "-u",
          join(root, "probe.py"),
        ),
      ) as { address: string }
    ).address;
  return {
    /** 起 core 和两个探针：`ask` 上报时带 agent 类型，`plain` 不带。 */
    start() {
      core("server", "start");
      return { ask: run("ask"), plain: run("plain") };
    },
    report(address: string, command: string) {
      core("keys", address, command, "enter");
    },
    /** core 记的实际行列。 */
    grid(address: string) {
      const { cols, rows } = JSON.parse(core("get", address, "--json")) as {
        cols: number;
        rows: number;
      };
      return `${cols}×${rows}`;
    },
    stop() {
      core("server", "stop");
    },
  };
}

type Core = ReturnType<typeof isolatedCore>;

/** 一个 Space、一个标签，左右两个窗格各放一个探针终端。 */
async function writeLayout(socketPath: string, ask: string, plain: string) {
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  const value = {
    spaces: [
      {
        id: "sp-alpha",
        name: "alpha",
        folder: "",
        tabs: [
          {
            id: "tb-alpha",
            name: "Main",
            root: {
              type: "row",
              id: "tb-alpha",
              children: [
                { id: "p-ask", type: "block", content: { terminal: ask } },
                { id: "p-plain", type: "block", content: { terminal: plain } },
              ],
            },
          },
        ],
      },
    ],
  };
  const reply = await layoutRpc(socketPath, "doc.set", { version, value });
  expect(reply.result).toEqual({ version: version + 1 });
}

const pane = (page: Page, title: string) =>
  page.locator('[data-slot="pane-card"]').filter({
    has: page.locator('[data-slot="pane-title"]', { hasText: new RegExp(`^${title}$`) }),
  });

/** 两种端共用的检查：标题栏各项、回复条与角标一致、状态变化后跟着变、输入即接管后行列仍与 core 一致。 */
async function checkPanes(page: Page, core: Core, terminals: { ask: string; plain: string }) {
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const ask = pane(page, "ask");
  const plain = pane(page, "plain");
  await expect(ask).toBeVisible({ timeout: 20_000 });
  await expect(plain).toBeVisible();

  // 状态图标、agent 名：上报了类型的显示 claude，没上报的不显示副标题。
  await expect(ask.locator('[data-slot="status-dot"]')).toHaveAttribute("data-tone", "attention", {
    timeout: 15_000,
  });
  await expect(plain.locator('[data-slot="status-dot"]')).toHaveAttribute("data-tone", "attention");
  await expect(ask.locator('[data-slot="pane-subtitle"]')).toHaveText("claude");
  await expect(plain.locator('[data-slot="pane-subtitle"]')).toHaveCount(0);

  // 列×行与 core 一致；没有接管按钮、只读标签或「本机操作中」。
  for (const [frame, address] of [
    [ask, terminals.ask],
    [plain, terminals.plain],
  ] as const) {
    await expect(frame.locator('[data-slot="pane-grid"]')).toHaveText(core.grid(address));
    await expect(frame.getByRole("button", { name: "Take control", exact: true })).toHaveCount(0);
    await expect(frame.getByText("Read-only", { exact: true })).toHaveCount(0);
    await expect(frame.getByText("This computer", { exact: true })).toHaveCount(0);
  }

  // 两个都在等你：角标 2，每个窗格的回复条写「还有 1 个在等你」。
  await expect(sidebar.getByLabel("2 items need you")).toBeVisible();
  for (const frame of [ask, plain]) {
    const bar = frame.locator('[data-slot="pane-attention"]');
    await expect(bar).toContainText(/^Waiting for reply · (just now|\d+ min)/);
    await expect(bar).toContainText("1 more needs you");
    await expect(bar.locator("kbd")).toHaveText(/^(⌘J|Ctrl\+J) Next$/);
  }

  // plain 转为进行中：它的回复条消失，ask 的回复条不再写「还有」，角标跟着变成 1。
  core.report(terminals.plain, "w");
  await expect(plain.locator('[data-slot="status-dot"]')).toHaveAttribute("data-tone", "active", {
    timeout: 15_000,
  });
  await expect(plain.locator('[data-slot="pane-attention"]')).toHaveCount(0);
  await expect(sidebar.getByLabel("1 item needs you")).toBeVisible();
  await expect(ask.locator('[data-slot="pane-attention"]')).not.toContainText("more need");

  // 打开即按窗格尺寸接管（ADR-0016），按键直接送达；标题栏写出的行列与 `hc get` 一致。
  const output = ask.getByRole("region", { name: "Terminal screen" });
  await output.press("Enter");
  await page.keyboard.type("x");
  await expect
    .poll(
      async () =>
        (await ask.locator('[data-slot="pane-grid"]').textContent()) === core.grid(terminals.ask),
      { timeout: 15_000 },
    )
    .toBe(true);
  return {
    askGrid: core.grid(terminals.ask),
    plainGrid: core.grid(terminals.plain),
  };
}

test("local workbench: pane header shows status, agent name, and core grid; typing takes control and waiting bar matches Inbox", async ({
  page,
}) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(180_000);
  const root = mkdtempSync("/tmp/sigo-pane-chrome-");
  const socket = join(root, "hc.sock");
  const core = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  try {
    const terminals = core.start();
    started = true;
    core.report(terminals.ask, "a");
    core.report(terminals.plain, "b");
    await writeLayout(socket, terminals.ask, terminals.plain);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(local.href);
    const grids = await checkPanes(page, core, terminals);
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-pane-chrome.png"),
    });
    console.log("本机页面窗格标题栏", { ...terminals, ...grids });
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
