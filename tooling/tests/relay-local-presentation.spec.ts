import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { runDevices } from "./companion-fixture.ts";
import { evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { startLinkedEnvironment } from "./linked-environment.ts";
import { decodePng } from "./png-pixels.ts";
import { cdpSampler, type FrameSampler, type SampledFrame } from "./window-frames.ts";

// SIGO-293（ADR-0028「挂载策略」）：经中继打开的远程电脑走本地呈现新路径——中继端到端加密转发同一种二进制记录，
// 远程 core 的终端按挂载策略挂（当前 Space 全挂、最近访问 8 个、每台电脑 2 MB/s）。真实隔离 core + 本地 Worker
// （账号 + 中继 + 托管静态站，读 apps/web/dist 与 _headers）+ `sigo login` 挂到账号的真实 Companion。
// 逐帧（CDP screencast）读切换：已挂载的当帧切换、中间帧为 0；未挂载的切换前主区保持旧画面，第一屏到了当帧切过去。
// 另验：静态站跨源隔离、流量上限断开最久没看的、断线自动恢复重显最新画面、撤权清画面；记录首屏与回显读数。
//   SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test \
//     --config tooling/tests/playwright.config.ts tooling/tests/relay-local-presentation.spec.ts --project web

const hc = process.env.SIGO_TEST_HC;
test.skip(!hc, "需要 SIGO_TEST_HC（真实 core）。");
test.setTimeout(360_000);

const GPU_ARGS = [
  "--enable-unsafe-webgpu",
  ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];
test.use({ launchOptions: { args: GPU_ARGS } });

const MB = 1024 * 1024;

type Rgb = readonly [number, number, number];
type Image = ReturnType<typeof decodePng>;
type Point = { x: number; y: number };

/** 探针色标（probe.py：序号 < 4 偏红，其余偏蓝）；序号 0 是 t7，之后按 extraTerminals 顺序。 */
function markerColor(index: number): Rgb {
  return index < 4 ? [180, 50 + 42 * (index % 4), 60] : [35, 50 + 42 * (index % 4), 190];
}
const COLORS: Rgb[] = [0, 1, 2, 3, 4].map(markerColor);
const SCENES = { a1: [0, 1], a2: [2], b1: [3], b2: [4] } as const;
type Scene = keyof typeof SCENES;

const pane = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });

function markersIn(image: Image, left: number): boolean[] {
  const counts = COLORS.map(() => 0);
  for (let y = 0; y < image.height; y += 1)
    for (let x = left; x < image.width; x += 1) {
      const [r, g, b] = image.at(x, y);
      for (let index = 0; index < COLORS.length; index += 1) {
        const color = COLORS[index]!;
        if (
          Math.abs(r - color[0]) <= 3 &&
          Math.abs(g - color[1]) <= 3 &&
          Math.abs(b - color[2]) <= 3
        ) {
          counts[index]! += 1;
          break;
        }
      }
    }
  return counts.map((count) => count >= 200);
}

interface SwitchReading {
  name: string;
  /** 切换时目标终端是否已挂载（已挂载的当帧切换；未挂载的等第一屏）。 */
  mounted: boolean;
  frames: number;
  /** 松开到主区首个新场景帧（未挂载时即首屏延迟）。 */
  mainMs: number | undefined;
  /** 主区中间帧：新旧之外（空白、混画、缺色标），或出现新场景后又回到旧场景。 */
  intermediate: number[];
  timeline: string[];
}

function inspectSwitch(
  frames: readonly SampledFrame[],
  from: readonly number[],
  to: readonly number[],
  left: number,
  released: number,
) {
  const states = frames.map(({ png }) => {
    const seen = markersIn(decodePng(png), left);
    const fromSeen = from.every((index) => seen[index]);
    const toSeen = to.every((index) => seen[index]);
    const fromAny = from.some((index) => seen[index]);
    const toAny = to.some((index) => seen[index]);
    return fromSeen && !toAny ? "old" : toSeen && !fromAny ? "new" : "mid";
  });
  const firstMain = states.indexOf("new");
  const intermediate: number[] = [];
  let reached = false;
  states.forEach((state, index) => {
    if (state === "new") reached = true;
    if (state === "mid" || (reached && state === "old")) intermediate.push(index);
  });
  return {
    frames: frames.length,
    mainMs: firstMain >= 0 ? frames[firstMain]!.time - released : undefined,
    intermediate,
    timeline: states.map(
      (state, index) => `${state}@${Math.round(frames[index]!.time - released)}`,
    ),
  };
}

/** 在隔离 core 里起一个干净的 bash（提示符固定为 `$ `），量回显用；给了 `script` 时改跑这段脚本。 */
function startShell(coreRoot: string, socket: string, script?: { name: string; command: string }) {
  const env = {
    PATH: process.env.PATH,
    HOME: coreRoot,
    HC_SESSION: basename(coreRoot),
    HC_SOCKET: socket,
    XDG_RUNTIME_DIR: coreRoot,
    XDG_CONFIG_HOME: coreRoot,
    XDG_STATE_HOME: coreRoot,
    XDG_DATA_HOME: coreRoot,
    XDG_CACHE_HOME: coreRoot,
  };
  const output = execFileSync(
    hc ?? "hc",
    [
      "run",
      "--bg",
      "--no-parent",
      "--no-notify",
      "--name",
      script?.name ?? "shell",
      "env",
      "PS1=$ ",
      "TERM=xterm-256color",
      "bash",
      "--norc",
      "--noprofile",
      ...(script ? ["-c", script.command] : ["-i"]),
    ],
    { env, cwd: coreRoot, encoding: "utf8", timeout: 10_000 },
  );
  return (JSON.parse(output) as { address: string }).address;
}

const spaceRow = (page: Page, name: string) =>
  page.locator('[data-slot="sidebar-spaces"] [data-slot="space-row"]').filter({ hasText: name });
const tabOf = (page: Page, name: string) =>
  page.getByRole("region", { name: "Tab bar" }).getByRole("tab", { name });

async function sidebarRight(page: Page) {
  // 撤权后工作台可能整页换成提示、没有侧栏：不等它出现（boundingBox 会一直等）。
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const box = (await sidebar.count()) ? await sidebar.boundingBox({ timeout: 5000 }) : null;
  return Math.ceil((box?.x ?? 0) + (box?.width ?? 0)) + 2;
}

async function shownScene(page: Page): Promise<Scene | undefined> {
  const seen = markersIn(decodePng(await page.screenshot()), await sidebarRight(page));
  return (Object.keys(SCENES) as Scene[]).find((scene) =>
    seen.every(
      (present, index) => present === (SCENES[scene] as readonly number[]).includes(index),
    ),
  );
}

async function center(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("元素不可见");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

interface RemoteMounts {
  mounted: string[];
  ready: string[];
}

/** 这台远程电脑挂载策略的状态（测试构建的埋点）。 */
function remoteMounts(page: Page, environmentId: string) {
  return page.evaluate((id) => {
    const hooks = Reflect.get(window, "sigoRemoteMounts") as
      | Record<string, () => RemoteMounts>
      | undefined;
    return hooks?.[id]?.();
  }, environmentId);
}

const keyOf = (address: string) => `\u0000${address}`;
const has = (keys: readonly string[] | undefined, address: string) =>
  !!keys?.some((key) => key.endsWith(keyOf(address)));

/** 主区某个窗格画布（单画布上的占位标记）上画了什么。 */
function paneText(page: Page, tab: string) {
  return page.evaluate(async (tabId) => {
    const host = Reflect.get(window, "sigoTerminalScreen") as
      | { screenText(element: Element): Promise<string | undefined> }
      | undefined;
    const marker = document.querySelector(`[data-scene-tab="${tabId}"] canvas[data-surface-pane]`);
    return marker && host ? ((await host.screenText(marker)) ?? "") : undefined;
  }, tab);
}

function quantile(values: readonly number[], q: number) {
  const sorted = [...values].toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))] ?? 0;
}

test("经中继：已挂载的切换当帧完成，未挂载的保留旧画面等第一屏；流量上限、断线恢复、撤权清画面", async ({
  browser,
}) => {
  const root = mkdtempSync("/tmp/sigo-relay-present-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: Awaited<ReturnType<typeof startLinkedEnvironment>> | undefined;
  const context = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  const evidence = evidenceDir("SIGO-293");
  const report: Record<string, unknown> = {};
  try {
    const socket = join(root, "core.sock");
    const coreRoot = join(root, "core");
    core = await startCore(coreRoot, "a-1", socket, {
      extraTerminals: ["a-2", "a-3", "b-1", "b-2"],
      sceneMarkers: "continuous",
      floods: [{ name: "flood", history: 200, rate: 3 * MB }],
    });
    const shell = startShell(coreRoot, socket);
    const [a2, a3, b1, b2] = core.extraAddresses ?? [];
    const flood = core.floodAddresses[0]!;
    const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
    await layoutRpc(socket, "doc.set", {
      version,
      value: {
        spaces: [
          {
            id: "sa",
            name: "甲",
            folder: "",
            tabs: [
              {
                id: "a1",
                name: "甲一",
                root: { id: "ra", type: "row", children: [pane("pa1", "t7"), pane("pa2", a2!)] },
              },
              { id: "a2", name: "甲二", root: pane("pa3", a3!) },
              { id: "a3", name: "甲三", root: pane("pa4", shell) },
            ],
          },
          {
            id: "sb",
            name: "乙",
            folder: "",
            tabs: [
              { id: "b1", name: "乙一", root: pane("pb1", b1!) },
              { id: "b2", name: "乙二", root: pane("pb2", b2!) },
            ],
          },
          {
            id: "sc",
            name: "丙",
            folder: "",
            tabs: [{ id: "c1", name: "刷屏", root: pane("pc1", flood) }],
          },
        ],
      },
    });
    linked = await startLinkedEnvironment({ browser, root, coreSocket: socket });
    const environmentId = linked.target.environmentId;

    const page = await context.newPage();
    await page.addInitScript(() => {
      const releases: number[] = [];
      Reflect.set(window, "__releases", releases);
      addEventListener(
        "pointerup",
        (event) => releases.push(performance.timeOrigin + event.timeStamp),
        true,
      );
    });
    // 终端只开数据通道（经中继的 /api/terminal/records 隧道）。
    await linked.signIn(page);
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);

    // 静态站（托管 Web）跨源隔离：_headers 的 COOP same-origin + COEP require-corp + CORP same-origin（SIGO-295）。
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    const headers = (await page.request.get(linked.site.entry)).headers();
    expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(headers["cross-origin-embedder-policy"]).toBe("require-corp");
    expect(headers["cross-origin-resource-policy"]).toBe("same-origin");

    await spaceRow(page, "甲").click();
    await expect(page.locator(".workspace-stage[data-canvas-stage]")).toBeVisible({
      timeout: 60_000,
    });
    await expect.poll(() => shownScene(page), { timeout: 60_000 }).toBe("a1");
    // 挂载策略：当前 Space（甲）全挂；乙、丙的终端没看过，不挂。
    await expect
      .poll(async () => {
        const state = await remoteMounts(page, environmentId);
        return [a3!, shell].every((address) => has(state?.ready, address));
      })
      .toBe(true);
    const initial = await remoteMounts(page, environmentId);
    expect(has(initial?.mounted, b1!) || has(initial?.mounted, flood)).toBe(false);

    const sampler: FrameSampler = cdpSampler(page);
    const readings: SwitchReading[] = [];
    report.switches = readings;
    async function switchTo(
      name: string,
      target: Locator,
      from: Scene,
      to: Scene,
      mounted: boolean,
    ) {
      const point = await center(target);
      await page.mouse.move(point.x, point.y);
      await page.waitForTimeout(250);
      const left = await sidebarRight(page);
      const frames = await sampler.sample(async () => {
        await page.mouse.down();
        await page.mouse.up();
      }, 1500);
      const released = await page.evaluate(
        () => (Reflect.get(window, "__releases") as number[]).at(-1) ?? 0,
      );
      await page.mouse.move(600, 10);
      await expect.poll(() => shownScene(page), { timeout: 15_000 }).toBe(to);
      const reading = {
        name,
        mounted,
        ...inspectSwitch(frames, SCENES[from], SCENES[to], left, released),
      };
      readings.push(reading);
      return reading;
    }

    // 一、当前 Space 里的标签（已挂载）：当帧切换。
    expect(
      (await switchTo("tab 甲一→甲二", tabOf(page, "甲二"), "a1", "a2", true)).intermediate,
    ).toEqual([]);
    expect(
      (await switchTo("tab 甲二→甲一", tabOf(page, "甲一"), "a2", "a1", true)).intermediate,
    ).toEqual([]);
    // 二、未挂载的 Space：主区保持旧画面（无空白、无半截画面），第一屏到了当帧切过去。
    const cold = await switchTo("space 甲→乙（未挂载）", spaceRow(page, "乙"), "a1", "b1", false);
    expect(cold.intermediate).toEqual([]);
    expect(cold.timeline.some((entry) => entry.startsWith("old@"))).toBe(true);
    // 三、切到乙后乙全挂；回到甲是最近访问，同样当帧切换。
    expect(
      (await switchTo("tab 乙一→乙二", tabOf(page, "乙二"), "b1", "b2", true)).intermediate,
    ).toEqual([]);
    expect(
      (await switchTo("space 乙→甲（最近访问）", spaceRow(page, "甲"), "b2", "a1", true))
        .intermediate,
    ).toEqual([]);
    expect(
      (await switchTo("space 甲→乙（最近访问）", spaceRow(page, "乙"), "a1", "b2", true))
        .intermediate,
    ).toEqual([]);
    await switchTo("space 乙→甲", spaceRow(page, "甲"), "b2", "a1", true);
    report.switches = readings;

    // 三之二（C4）：同 Space 换到第一屏未到的标签时，标签栏与地址都留在旧标签，第一屏到了才和主区一起切过去。
    // 新标签的终端每 10 ms 输出一行，一直不静默，第一屏按 1 s 上限才就绪，点击一定落在等待里。
    const ticker = startShell(coreRoot, socket, {
      name: "ticker",
      command: "while :; do echo tick; sleep 0.01; done",
    });
    {
      const { version: current, value } = (await layoutRpc(socket, "doc.get")).result as {
        version: number;
        value: { spaces: { id: string; tabs: unknown[] }[] };
      };
      const spaces = value.spaces.map((item) =>
        item.id === "sa"
          ? { ...item, tabs: [...item.tabs, { id: "a4", name: "甲四", root: pane("pa5", ticker) }] }
          : item,
      );
      await layoutRpc(socket, "doc.set", { version: current, value: { ...value, spaces } });
    }
    await expect(tabOf(page, "甲四")).toBeVisible({ timeout: 15_000 });
    const tabState = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('[role="tablist"] [role="tab"]')]
          .filter((tab) => tab.getAttribute("aria-selected") === "true")
          .map((tab) => tab.textContent?.trim() ?? "")
          .join("|"),
      );
    await tabOf(page, "甲四").click();
    const waiting: string[] = [];
    for (let index = 0; index < 8; index += 1) {
      waiting.push(
        `${await tabState()}@${JSON.stringify(await page.evaluate(() => history.state?.tabId ?? null))}`,
      );
      await page.waitForTimeout(40);
    }
    report.tabWhileWaiting = waiting;
    // 等待期间：选中的仍是甲一，地址里的标签也没跟过去（主区还是旧画面）。
    expect(waiting.every((entry) => entry.startsWith("甲一@"))).toBe(true);
    expect(waiting.some((entry) => entry.includes('"a4"'))).toBe(false);
    await expect.poll(tabState, { timeout: 10_000 }).toBe("甲四");
    await expect.poll(() => page.evaluate(() => history.state?.tabId ?? null)).toBe("a4");
    await tabOf(page, "甲一").click();
    await expect.poll(() => shownScene(page), { timeout: 15_000 }).toBe("a1");

    // 四、回显读数：甲三的 bash，按下到画面出现所打的字（经中继往返，本机 Miniflare）。
    await tabOf(page, "甲三").click();
    await expect
      .poll(async () => (await paneText(page, "a3"))?.trimEnd().split("\n").at(-1), {
        timeout: 30_000,
      })
      .toBe("$");
    const echo: number[] = [];
    let typed = "";
    for (const char of "echoprobe") {
      typed += char;
      const started = Date.now();
      await page.keyboard.press(char);
      await expect
        .poll(async () => (await paneText(page, "a3"))?.includes(`$ ${typed}`), {
          intervals: [2],
          timeout: 10_000,
        })
        .toBe(true);
      echo.push(Date.now() - started);
    }
    report.echoMs = { p50: quantile(echo, 0.5), p95: quantile(echo, 0.95), all: echo };

    // 五、流量上限（review B9）：worker 打开中继隧道时声明 2 MB/s，Companion 按它延后转发。看一眼丙（3 MB/s 刷屏）
    // 再回甲：它留在最近访问里一直挂着（客户端不再按流量断挂载），当前 Space 的终端照常挂着、回显照常。
    await spaceRow(page, "丙").click();
    await expect
      .poll(async () => has((await remoteMounts(page, environmentId))?.ready, flood), {
        timeout: 30_000,
      })
      .toBe(true);
    // 回甲时停在上次的标签甲三（bash，不在 SCENES 色块里）：等它的提示符画出来。
    await spaceRow(page, "甲").click();
    await expect
      .poll(async () => (await paneText(page, "a3"))?.includes("$ "), { timeout: 10_000 })
      .toBe(true);
    await page.waitForTimeout(1500);
    const capped = await remoteMounts(page, environmentId);
    report.afterBudget = capped;
    expect(has(capped?.mounted, flood)).toBe(true);
    expect(has(capped?.mounted, "t7") && has(capped?.mounted, shell)).toBe(true);
    const floodEcho: number[] = [];
    typed = "";
    await page.keyboard.press("Control+U");
    for (const char of "underflood") {
      typed += char;
      const started = Date.now();
      await page.keyboard.press(char);
      await expect
        .poll(async () => (await paneText(page, "a3"))?.includes(`$ ${typed}`), {
          intervals: [2],
          timeout: 10_000,
        })
        .toBe(true);
      floodEcho.push(Date.now() - started);
    }
    report.echoUnderFloodMs = {
      p50: quantile(floodEcho, 0.5),
      p95: quantile(floodEcho, 0.95),
      all: floodEcho,
    };

    // 六、断线自动恢复：重启 Companion（数据通道随之断开），画面一直留着，恢复后显示最新画面（TICK 继续走）。
    await tabOf(page, "甲一").click();
    await expect.poll(() => shownScene(page)).toBe("a1");
    const tickOf = (text: string | undefined) => Number(/TICK-(\d+)/.exec(text ?? "")?.[1] ?? -1);
    const before = tickOf(await paneText(page, "a1"));
    expect(before).toBeGreaterThan(0);
    const blank: number[] = [];
    const watching = { on: true };
    const watch = (async () => {
      while (watching.on) {
        const text = await paneText(page, "a1");
        if (!text?.trim()) blank.push(Date.now());
        await page.waitForTimeout(20);
      }
    })();
    const restartAt = Date.now();
    await linked.restartCompanion();
    await expect
      .poll(async () => tickOf(await paneText(page, "a1")), { timeout: 60_000 })
      .toBeGreaterThan(before + 5);
    const latest = (await core.probe()).tick ?? 0;
    expect(Math.abs(latest - tickOf(await paneText(page, "a1")))).toBeLessThanOrEqual(5);
    report.reconnectMs = Date.now() - restartAt;
    watching.on = false;
    await watch;
    expect(blank).toEqual([]);

    // 七、撤权：在电脑上撤销这台设备，已开的数据通道立即结束，画面清掉。
    const listed = runDevices(linked.env);
    const device = /^\s*([0-9a-f]{12})\s/m.exec(listed.output)?.[1];
    expect(device, listed.output).toBeTruthy();
    const commandAt = Date.now();
    const revoked = runDevices(linked.env, "revoke", device!);
    // 命令行进程启动要几百毫秒；撤销在它退出前已提交，从退出时刻量起才是 Companion 推送到清屏的耗时。
    const revokedAt = Date.now();
    expect(revoked.code, revoked.output).toBe(0);
    await expect
      .poll(async () => (await paneText(page, "a1")) ?? "", { intervals: [5], timeout: 15_000 })
      .toBe("");
    report.revokeClearMs = Date.now() - revokedAt;
    report.revokeCommandMs = revokedAt - commandAt;
    expect(await shownScene(page)).toBeUndefined();

    console.info("SIGO-293 读数", JSON.stringify(report));
    writeFileSync(join(evidence, "relay-local-presentation.json"), JSON.stringify(report, null, 2));
  } catch (error) {
    console.info("Companion 输出", linked?.companion.output());
    if (Object.keys(report).length)
      writeFileSync(
        join(evidence, "relay-local-presentation.partial.json"),
        JSON.stringify(report, null, 2),
      );
    throw error;
  } finally {
    await context.close().catch(() => undefined);
    await linked?.dispose().catch(() => undefined);
    await core?.stop().catch(() => undefined);
    rmSync(root, { recursive: true, force: true });
  }
});
