import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { runCompanion } from "./companion-fixture.ts";
import { evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";

// SIGO-289（ADR-0028）：桌面工作台走本地 VT 新路径。窗口跨源隔离；终端数据通道由页面的 worker 直接持有——
// 桌面托管 Companion 时经主进程交接的 MessagePort 直达托管 Companion，命令行先起 Companion 时 worker 直连它的回环
// WebSocket（握手 cookie 由主进程补上）。主进程不转发终端字节，开关打开时也不再起终端 Host 进程。
// 真实隔离 core：字节与 PTY 尺寸只信探针；画面以渲染器画上的文字（screenText）为准。
// 过渡期新路径由本页 localStorage 开关打开（local-presentation-switch.ts 的 LOCAL_PRESENTATION_SWITCH）。

const hc = process.env.SIGO_TEST_HC;

let root: string | undefined;
let app: ElectronApplication | undefined;
let cli: ReturnType<typeof runCompanion> | undefined;
let core: Awaited<ReturnType<typeof startCore>> | undefined;

test.afterEach(async () => {
  await app?.close();
  await cli?.stop();
  await core?.stop();
  if (root) rmSync(root, { recursive: true, force: true });
  app = undefined;
  cli = undefined;
  core = undefined;
  root = undefined;
});

/** 主进程起过的 utility process 名字（托管 Companion、终端 Host）。 */
function utilities(electron: ElectronApplication) {
  return electron.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .filter((metric) => metric.type === "Utility")
      .map((metric) => metric.name ?? ""),
  );
}

/** 探针终端放在桌面与命令行都会扫描的 `$XDG_RUNTIME_DIR/herdr-core/` 下，另起一个右侧终端，布局放左右两格。 */
async function prepareCore() {
  root = mkdtempSync("/tmp/hbdl-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  core = await startCore(join(root, "core"), "lvt-left", socket, { extraTerminals: ["lvt-right"] });
  const [right] = core.extraAddresses;
  if (!right) throw new Error("没有第二个终端。");
  const leaf = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });
  expect(
    (
      await layoutRpc(socket, "doc.set", {
        version: 0,
        value: {
          spaces: [
            {
              id: "space",
              name: "本地呈现",
              folder: "",
              tabs: [
                {
                  id: "tab",
                  name: "分屏",
                  root: {
                    id: "row",
                    type: "row",
                    children: [leaf("left", "t7"), leaf("right", right)],
                  },
                },
              ],
            },
          ],
        },
      })
    ).result,
  ).toEqual({ version: 1 });
  return root;
}

/**
 * 打开开关后重启桌面（开关在工作台分区的 localStorage 里，重启后仍在）：页面从第一次加载起就走新路径，
 * 不连终端 Host。记下主进程回给页面的数据通道是哪一种（端口还是回环地址）。
 */
async function launchSwitchedOn(directory: string) {
  const first = await launchDesktop(directory);
  const page = await first.firstWindow({ timeout: 10_000 });
  await page.evaluate(() => localStorage.setItem("sigo:local-presentation", "on"));
  await first.close();
  app = await launchDesktop(directory);
  const window = await app.firstWindow({ timeout: 10_000 });
  await window.evaluate(() => {
    const links: string[] = [];
    Reflect.set(globalThis, "__recordLinks", links);
    globalThis.addEventListener("message", (event: MessageEvent) => {
      const data: unknown = event.data;
      if (
        typeof data === "object" &&
        data !== null &&
        "sigo" in data &&
        data.sigo === "terminal-records-link" &&
        "link" in data
      )
        links.push(`${(data.link as { kind: string }).kind}:${event.ports.length}`);
    });
  });
  return { electron: app, window };
}

/** 打开左右分屏的那个标签（侧栏 Space → 标签）。 */
async function openSplit(window: Page) {
  await window.getByRole("button", { name: "本地呈现" }).first().click();
  await expect(window.getByRole("region", { name: "终端画面" })).toHaveCount(2, {
    timeout: 20_000,
  });
}

/** 第 index 个窗格的渲染器画上的文字。 */
function paneText(window: Page, index: number) {
  return window.evaluate(async (at) => {
    const host = Reflect.get(window, "sigoTerminalHost") as
      | { screenText(element: Element): Promise<string | undefined> }
      | undefined;
    const canvas = document.querySelectorAll('[data-slot="pane-card"] .terminal-viewport canvas')[
      at
    ];
    return (canvas && (await host?.screenText(canvas))?.replaceAll("\n", "")) ?? "";
  }, index);
}

/** 第 index 个窗格标出的 core 行列。 */
async function paneGrid(window: Page, index: number): Promise<[number, number] | undefined> {
  const label = await window
    .locator('[data-slot="pane-card"] [data-slot="pane-grid"]')
    .nth(index)
    .getAttribute("aria-label");
  const [, cols, rows] = /^(\d+) 列 (\d+) 行$/.exec(label ?? "") ?? [];
  return cols && rows ? [Number(cols), Number(rows)] : undefined;
}

/** 按一次键，等左窗格画上 `expected`，返回毫秒（按键在页面里合成，回显以渲染器画上的文字为准）。 */
function echoLatency(window: Page, key: string, expected: string) {
  return window.evaluate(
    async ([key, expected]) => {
      const host = Reflect.get(window, "sigoTerminalHost") as {
        screenText(element: Element): Promise<string | undefined>;
      };
      const canvas = document.querySelector('[data-slot="pane-card"] .terminal-viewport canvas');
      const input = document.activeElement;
      if (!canvas || !(input instanceof HTMLElement)) throw new Error("终端没有焦点");
      const init = { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true };
      const begin = performance.now();
      input.dispatchEvent(new KeyboardEvent("keydown", init));
      input.dispatchEvent(new KeyboardEvent("keyup", init));
      for (;;) {
        const text = await host.screenText(canvas);
        if (text?.replaceAll("\n", "").includes(expected)) return performance.now() - begin;
        if (performance.now() - begin > 5000) throw new Error(`回显没出现：${expected}`);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    },
    [key, expected] as const,
  );
}

function percentile(values: readonly number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? NaN;
}

/**
 * 共用核对：跨源隔离、主进程没起 Host、两格画面与各自 PTY 行列一致、输入按序到左边探针且回显画上；
 * 返回按键到回显的读数。
 */
async function verifyWorkbench(electron: ElectronApplication, window: Page) {
  const hostRequests: string[] = [];
  window.on("request", (request) => {
    const path = URL.parse(request.url())?.pathname ?? "";
    if (/^\/api\/(terminal\/(screen|events|input|control)|observe)/.test(path))
      hostRequests.push(path);
  });
  expect(await window.evaluate(() => crossOriginIsolated)).toBe(true);
  await openSplit(window);
  await expect.poll(() => paneText(window, 0), { timeout: 20_000 }).toContain("KEYS[]");
  await expect.poll(() => paneText(window, 1), { timeout: 20_000 }).toContain("KEYS[]");

  // 打开即按本窗格尺寸接管（ADR-0016）：两格各自的 PTY 行列等于窗格标出的行列，没送任何按键。
  const probes = [() => core!.probe(), () => core!.probeExtra!(0)];
  for (const [index, probe] of probes.entries()) {
    await expect
      .poll(async () => (await probe()).grid.join() === (await paneGrid(window, index))?.join(), {
        timeout: 20_000,
      })
      .toBe(true);
    expect((await probe()).keys).toBe("");
  }

  // 输入：点进左格，字母、回车、Ctrl+C 按序到探针，回显画上。
  await window.getByRole("region", { name: "终端画面" }).first().press("Enter");
  await window.keyboard.type("ab");
  await window.keyboard.press("Enter");
  await window.keyboard.press("Control+c");
  await expect.poll(async () => (await core!.probe()).keys).toBe("61620d03");
  await expect.poll(() => paneText(window, 0)).toContain("KEYS[61620d03]");
  expect((await core!.probeExtra!(0)).keys).toBe("");

  let keys = "61620d03";
  const samples: number[] = [];
  for (let index = 0; index < 23; index++) {
    const letter = "abcdefghij"[index % 10] as string;
    keys += letter.charCodeAt(0).toString(16);
    const ms = await echoLatency(window, letter, `KEYS[${keys}`);
    // 前 3 次热身。
    if (index >= 3) samples.push(ms);
  }
  await expect.poll(async () => (await core!.probe()).keys).toBe(keys);

  // 主进程不起终端 Host、页面不走 Host 的画面 / 查看 / 输入接口：终端字节只在数据通道上。
  expect(await utilities(electron)).not.toContain("Sigo Terminal Host");
  expect(hostRequests).toEqual([]);
  return {
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    n: samples.length,
    samples,
  };
}

test("桌面托管 Companion：窗口跨源隔离，数据通道经 MessagePort 直达托管 Companion，分屏两格查看、输入正确 @desktop", async () => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.skip(!hc, "需要 SIGO_TEST_HC：PTY 字节与尺寸要真实 core");
  test.setTimeout(120_000);
  const directory = await prepareCore();
  const { electron, window } = await launchSwitchedOn(directory);
  await expect.poll(() => utilities(electron), { timeout: 15_000 }).toContain("Sigo Companion");
  const reading = await verifyWorkbench(electron, window);
  // 主进程回的是一条端口（托管），不是回环地址。
  expect(await window.evaluate(() => Reflect.get(window, "__recordLinks"))).toEqual(["port:1"]);
  await window.screenshot({ path: join(evidenceDir("SIGO-289"), "hosted-split.png") });
  writeFileSync(
    join(evidenceDir("SIGO-289"), "hosted-latency.json"),
    JSON.stringify(reading, null, 2),
  );
  console.log("SIGO-289 托管（MessagePort）按键到回显", JSON.stringify(reading));
});

test("命令行先起 Companion：桌面不托管，数据通道 worker 直连回环 WebSocket，分屏两格查看、输入正确 @desktop", async () => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.skip(!hc, "需要 SIGO_TEST_HC：PTY 字节与尺寸要真实 core");
  test.setTimeout(120_000);
  const directory = await prepareCore();
  cli = runCompanion({
    PATH: process.env.PATH,
    HOME: directory,
    XDG_RUNTIME_DIR: directory,
    XDG_CONFIG_HOME: directory,
    XDG_STATE_HOME: directory,
    XDG_DATA_HOME: directory,
    XDG_CACHE_HOME: directory,
    SIGO_STATE_DIR: join(directory, "state"),
    SIGO_PORT: "0",
  });
  await cli.origin;
  const { electron, window } = await launchSwitchedOn(directory);
  const reading = await verifyWorkbench(electron, window);
  expect(await utilities(electron)).not.toContain("Sigo Companion");
  expect(await window.evaluate(() => Reflect.get(window, "__recordLinks"))).toEqual([
    "websocket:0",
  ]);
  await window.screenshot({ path: join(evidenceDir("SIGO-289"), "loopback-split.png") });
  writeFileSync(
    join(evidenceDir("SIGO-289"), "loopback-latency.json"),
    JSON.stringify(reading, null, 2),
  );
  console.log("SIGO-289 命令行 Companion（回环 WebSocket）按键到回显", JSON.stringify(reading));
});
