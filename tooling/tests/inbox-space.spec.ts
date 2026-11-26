import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { _electron, expect, test, type Page } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { skipOnboarding } from "./desktop-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// F4（SIGO-102）：Inbox 行副标题显示终端所属的 Space 名；终端不在任何窗格里时退回 cwd 的目录名。
// 期望值来自独立来源：直接写 core 的 herdr-app 布局文档，再看页面；不经过 UI 造布局。
// Web 经中继跑一遍，桌面直连本机 core 再跑一遍。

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
      const { address } = JSON.parse(
        core(
          "run",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--name",
          "ask",
          "python3",
          "-u",
          join(root, "probe.py"),
        ),
      ) as { address: string };
      return address;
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

async function readVersion(socketPath: string) {
  const reply = await layoutRpc(socketPath, "doc.get");
  return (reply.result as { version: number }).version;
}

async function writeSpaces(socketPath: string, spaces: object[]) {
  const version = await readVersion(socketPath);
  const reply = await layoutRpc(socketPath, "doc.set", { version, value: { spaces } });
  expect(reply.result).toEqual({ version: version + 1 });
}

const subtitle = (sidebar: ReturnType<Page["locator"]>, address: string) =>
  sidebar.locator(`[data-inbox-entry*='"${address}"'] [data-slot="inbox-space"]`);

test("Web：Inbox 行副标题显示 Space 名，不在窗格时退回目录名，移动后更新", async ({
  page,
  browser,
}) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(180_000);
  const root = mkdtempSync("/tmp/sigo-inbox-space-");
  const socket = join(root, "hc.sock");
  const { start, report, stop } = isolatedCore(root, socket);
  let linked: LinkedEnvironment | undefined;
  let started = false;
  try {
    const address = start();
    started = true;
    linked = await startLinkedEnvironment({ browser, root, coreSocket: socket });
    await linked.signIn(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);
    report(address, "b");
    const sidebar = page.getByRole("complementary", { name: "侧栏" });
    await expect(subtitle(sidebar, address)).toBeVisible({ timeout: 20_000 });

    // 布局里还没有这个终端：副标题是 cwd 最后一段（探针以测试根目录为 cwd 启动）。
    await expect(subtitle(sidebar, address)).toHaveText(basename(root));

    // 终端放进 alpha 的窗格：副标题变成 Space 名。
    await writeSpaces(socket, [space("sp-alpha", "alpha", address)]);
    await expect(subtitle(sidebar, address)).toHaveText("alpha", { timeout: 15_000 });

    // 把终端移到 beta：副标题跟着更新。
    await writeSpaces(socket, [space("sp-beta", "beta", address)]);
    await expect(subtitle(sidebar, address)).toHaveText("beta", { timeout: 15_000 });

    // 终端不在任何窗格里：退回目录名。
    await writeSpaces(socket, [space("sp-beta", "beta", "t-other")]);
    await expect(subtitle(sidebar, address)).toHaveText(basename(root), { timeout: 15_000 });

    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-inbox-space.png"),
    });
    console.log("Web Inbox 副标题", { address, folder: basename(root) });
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

test("桌面：Inbox 行副标题显示 Space 名，不在窗格时退回目录名，移动后更新", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-inbox-space-desk-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  const { start, report, stop } = isolatedCore(root, socket);
  let started = false;
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
  try {
    const address = start();
    started = true;
    // 只验工作台：首次启动引导记为已走完（引导由 desktop-core-lost.spec 验）。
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
    const sidebar = page.getByRole("complementary", { name: "侧栏" });
    await expect(sidebar.getByText("这台电脑的终端还没有上报 agent 状态。")).toBeVisible({
      timeout: 20_000,
    });
    report(address, "b");
    await expect(subtitle(sidebar, address)).toBeVisible({ timeout: 20_000 });
    await expect(subtitle(sidebar, address)).toHaveText(basename(root));

    await writeSpaces(socket, [space("sp-alpha", "alpha", address)]);
    await expect(subtitle(sidebar, address)).toHaveText("alpha", { timeout: 15_000 });

    await writeSpaces(socket, [space("sp-beta", "beta", address)]);
    await expect(subtitle(sidebar, address)).toHaveText("beta", { timeout: 15_000 });

    await writeSpaces(socket, [space("sp-beta", "beta", "t-other")]);
    await expect(subtitle(sidebar, address)).toHaveText(basename(root), { timeout: 15_000 });

    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop-inbox-space.png"),
    });
    console.log("桌面 Inbox 副标题", { address, folder: basename(root) });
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
