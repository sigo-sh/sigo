import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { _electron, expect, test, type Page } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// G4（SIGO-105）：拖动窗格之间的分隔线。拖动过程中画面跟手、core 的布局版本不动（不发 intent）；
// 松手后只写一次 resize-split，权重落进 core 的 herdr-app 文档，第二个客户端和重开的窗口按同一比例显示。
// 期望值来自独立来源：版本和权重直接读 core 文档，窗格尺寸读浏览器实际布局。Web 经中继跑，桌面直连本机 core 跑。

const hc = process.env.SIGO_TEST_HC;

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
  const run = (name: string) =>
    (
      JSON.parse(
        core("run", "--bg", "--no-parent", "--no-notify", "--name", name, "/bin/sleep", "600"),
      ) as { address: string }
    ).address;
  return {
    start() {
      core("server", "start");
      return { left: run("left"), right: run("right") };
    },
    stop() {
      core("server", "stop");
    },
  };
}

/** 一个标签，左右两格，不带权重（各占一半）。 */
async function writeLayout(socket: string, left: string, right: string) {
  const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
  const value = {
    spaces: [
      {
        id: "sp-split",
        name: "split",
        folder: "",
        tabs: [
          {
            id: "tb-split",
            name: "Main",
            root: {
              type: "row",
              id: "tb-split",
              children: [
                { id: "p-left", type: "block", content: { terminal: left } },
                { id: "p-right", type: "block", content: { terminal: right } },
              ],
            },
          },
        ],
      },
    ],
  };
  expect((await layoutRpc(socket, "doc.set", { version, value })).result).toEqual({
    version: version + 1,
  });
}

async function readDocument(socket: string) {
  const { version, value } = (await layoutRpc(socket, "doc.get")).result as {
    version: number;
    value: {
      spaces: { tabs: { root: { children: { id: string; size?: { weight?: number } }[] } }[] }[];
    };
  };
  const children = value.spaces[0]?.tabs[0]?.root.children ?? [];
  return { version, weights: children.map(({ size }) => size?.weight ?? null) };
}

async function paneWidths(page: Page) {
  const frames = page.locator('[data-slot="pane-frame"]');
  const [left, right] = [await frames.first().boundingBox(), await frames.last().boundingBox()];
  if (!left || !right) throw new Error("窗格不可见。");
  return { left: left.width, right: right.width, ratio: left.width / (left.width + right.width) };
}

/** 拖动分隔线：按住后分步移动，中途核对画面跟手且 core 文档版本不变，最后松手。 */
async function dragDivider(page: Page, socket: string, distance: number) {
  const divider = page.getByRole("separator", { name: "调整窗格大小" });
  await expect(divider).toHaveCount(1, { timeout: 20_000 });
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  const line = await divider.boundingBox();
  if (!line) throw new Error("分隔线不可见。");
  const before = await paneWidths(page);
  const { version } = await readDocument(socket);
  const x = line.x + line.width / 2;
  const y = line.y + line.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + distance / 2, y, { steps: 8 });
  // 跟手：左格随指针变宽，右格同量变窄。
  await expect
    .poll(async () => Math.abs((await paneWidths(page)).left - before.left - distance / 2))
    .toBeLessThanOrEqual(1);
  await page.mouse.move(x + distance, y, { steps: 8 });
  await expect
    .poll(async () => Math.abs((await paneWidths(page)).left - before.left - distance))
    .toBeLessThanOrEqual(1);
  const during = await paneWidths(page);
  expect(Math.abs(during.right - (before.right - distance))).toBeLessThanOrEqual(1);
  // 按住期间等过一个布局轮询周期（3 秒），core 文档版本仍不变：拖动中没有发 intent。
  await page.waitForTimeout(3_500);
  expect((await readDocument(socket)).version).toBe(version);
  await page.mouse.up();
  // 松手只写一次。
  await expect.poll(async () => (await readDocument(socket)).version).toBe(version + 1);
  const written = await readDocument(socket);
  await page.waitForTimeout(1_000);
  expect((await readDocument(socket)).version).toBe(version + 1);
  const [left, right] = written.weights;
  if (typeof left !== "number" || typeof right !== "number") throw new Error("没有写回权重。");
  expect(left + right).toBeCloseTo(2, 3);
  // 写回的比例与松手时的画面一致。
  expect(left / (left + right)).toBeCloseTo(during.ratio, 2);
  await expect(divider).toHaveAttribute("aria-valuenow", String(Math.round(during.ratio * 100)));
  return { before, during, weights: written.weights, version: version + 1 };
}

async function expectRatio(page: Page, ratio: number) {
  await expect(page.locator('[data-slot="pane-frame"]')).toHaveCount(2, { timeout: 20_000 });
  await expect
    .poll(async () => Math.round((await paneWidths(page)).ratio * 100), { timeout: 15_000 })
    .toBe(Math.round(ratio * 100));
}

test("Web：拖动分隔线跟手、松手写回一次，第二个浏览器和刷新后比例一致", async ({
  page,
  browser,
}) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(180_000);
  const root = mkdtempSync("/tmp/sigo-split-");
  const socket = join(root, "hc.sock");
  const core = isolatedCore(root, socket);
  const other = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  let linked: LinkedEnvironment | undefined;
  let started = false;
  try {
    const terminals = core.start();
    started = true;
    await writeLayout(socket, terminals.left, terminals.right);
    linked = await startLinkedEnvironment({ browser, root, coreSocket: socket });
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const client of [page, other]) {
      await linked.signIn(client);
      await client.goto(linked.remoteHref);
    }
    await linked.confirmDevices(page, other);
    await expectRatio(page, 0.5);
    await expectRatio(other, 0.5);

    const result = await dragDivider(page, socket, 200);
    // 第二个浏览器（窗口宽度不同）按同一比例显示。
    await expectRatio(other, result.during.ratio);
    // 刷新后仍是这个比例。
    await page.reload();
    await expectRatio(page, result.during.ratio);
    await page.screenshot({ path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-split.png") });
    console.log("Web 分隔线拖动", result);
  } finally {
    await other.close();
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

test("桌面：拖动分隔线跟手、松手写回一次，关窗重开后比例一致", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-split-desk-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  const core = isolatedCore(root, socket);
  const desktop = new URL("../../apps/desktop/", import.meta.url).pathname;
  let started = false;
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
  const launch = () =>
    _electron.launch({
      executablePath: execFileSync(process.execPath, ["-p", 'require("electron")'], {
        cwd: desktop,
        encoding: "utf8",
      }).trim(),
      args: [desktop, `--user-data-dir=${join(root, "desktop")}`],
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
  try {
    const terminals = core.start();
    started = true;
    await writeLayout(socket, terminals.left, terminals.right);
    app = await launch();
    let page = await app.firstWindow({ timeout: 10_000 });
    await expectRatio(page, 0.5);
    const result = await dragDivider(page, socket, -160);

    // 关窗后重开（macOS 上程序留在托盘，activate 重开窗口；其它平台重启程序）。
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
    await expect.poll(() => app?.windows().length ?? 0).toBe(0);
    if (process.platform === "darwin") {
      await app.evaluate(({ app }) => {
        app.emit("activate", {}, false);
      });
    } else {
      await app.close();
      app = await launch();
    }
    page = await app.firstWindow({ timeout: 10_000 });
    await expectRatio(page, result.during.ratio);
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop-split.png"),
    });
    console.log("桌面分隔线拖动", result);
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
