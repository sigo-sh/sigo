import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import { installTunnelProbe } from "./tunnel-probe.ts";

// G4（SIGO-105）：拖动窗格之间的分隔线。拖动过程中画面跟手、core 的布局版本不动（不发 intent）；
// 松手后只写一次 resize-split，权重落进 core 的 herdr-app 文档，第二个客户端和重开的窗口按同一比例显示。
// 期望值来自独立来源：版本和权重直接读 core 文档，窗格尺寸读浏览器实际布局，发了几次写布局请求读页面实际发出的请求
// （Web 读中继隧道加密前的请求，桌面读页面的 fetch）。Web 经中继跑，桌面直连本机 core 跑。

/** 页面依次发出的环境请求路径。 */
type RequestLog = () => Promise<string[]>;

/** 桌面：记下页面 fetch 的环境接口路径，去掉 `/api/computers/<id>` 的电脑段，与 Web 隧道里的路径同形。要在页面载入前装上。 */
async function fetchLog(page: Page): Promise<RequestLog> {
  await page.addInitScript(() => {
    const paths: string[] = [];
    Reflect.set(window, "sigoRequests", paths);
    const native = window.fetch;
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      paths.push(new URL(url, location.href).pathname);
      return native.call(window, input, init);
    };
  });
  return async () =>
    (await page.evaluate(() => [...(Reflect.get(window, "sigoRequests") as string[])])).map(
      (path) => path.replace(/^\/api\/computers\/[^/]+\//, "/api/"),
    );
}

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
async function dragDivider(page: Page, socket: string, distance: number, requests: RequestLog) {
  const count = async (suffix: string) =>
    (await requests()).filter((path) => path.endsWith(suffix)).length;
  const edits = () => count("/api/layout/edit");
  const reads = () => count("/api/layout");
  const editsBefore = await edits();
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
  // 按住期间以页面下一次布局读取（3 秒轮询）为屏障：拖动中页面没有发写布局请求，core 文档版本也不变。
  const readsHeld = await reads();
  await expect.poll(reads, { timeout: 10_000 }).toBeGreaterThan(readsHeld);
  expect(await edits()).toBe(editsBefore);
  expect((await readDocument(socket)).version).toBe(version);
  await page.mouse.up();
  // 松手只写一次：页面发出一次写布局请求，core 版本加一。
  await expect.poll(edits).toBe(editsBefore + 1);
  await expect.poll(async () => (await readDocument(socket)).version).toBe(version + 1);
  const written = await readDocument(socket);
  // 写回之后再以下一次布局读取为屏障：没有补发第二次写。
  const readsWritten = await reads();
  await expect.poll(reads, { timeout: 10_000 }).toBeGreaterThan(readsWritten);
  expect(await edits()).toBe(editsBefore + 1);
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
    const tunnel = await installTunnelProbe(page);
    for (const client of [page, other]) {
      await linked.signIn(client);
      await client.goto(linked.remoteHref);
    }
    await linked.confirmDevices(page, other);
    await expectRatio(page, 0.5);
    await expectRatio(other, 0.5);

    const result = await dragDivider(page, socket, 200, async () =>
      (await tunnel.requests()).map(({ path }) => path),
    );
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

test("桌面：拖动分隔线跟手、松手写回一次，关窗重开后比例一致 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-split-desk-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  const core = isolatedCore(root, socket);
  let started = false;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  const launch = () => launchDesktop(root);
  try {
    const terminals = core.start();
    started = true;
    await writeLayout(socket, terminals.left, terminals.right);
    app = await launch();
    let page = await app.firstWindow({ timeout: 10_000 });
    // 记请求的钩子在页面载入前装上，重载一次让它生效。
    const requests = await fetchLog(page);
    await page.reload();
    await expectRatio(page, 0.5);
    const result = await dragDivider(page, socket, -160, requests);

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
