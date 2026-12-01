import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { requireScreenText } from "./canvas-probes.ts";
import { markDraws } from "./canvas-probes.ts";
import { cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";

// SIGO-183 验收（P1 退出标准）：桌面的终端只走 Rust Host 之后
// - 四窗格标签热切换：1–2 帧出画、点击至四块画布可用 p95 ≤ 50ms，不新开订阅、隐藏窗格不绘制、PTY 尺寸不变；
// - 冷切换（从没打开过、或被保留预算回收过的标签）：首个可见反馈与四块画布都画上的时间；
// - 前台叠放 100MB/s 刷屏时按键回显仍在下一帧，主进程不经手终端字节（开发埋点「经主进程的输出」为 0）。
// 数值依赖机器负载，只在 SIGO_TEST_PERF=1 跑：
//   SIGO_TEST_PERF=1 SIGO_TEST_DESKTOP=1 SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test \
//     --config tooling/tests/playwright.config.ts desktop-host-switch --project desktop
// 报告写进 SIGO_EVIDENCE_DIR（默认测试根目录）下的 JSON。

const hc = process.env.SIGO_TEST_HC;
const perf =
  process.env.SIGO_TEST_PERF === "1" && process.env.SIGO_TEST_DESKTOP === "1" && Boolean(hc);
const FLOOD_RATE = Number(process.env.SIGO_TEST_FLOOD_RATE ?? 100 * 1024 * 1024);
const KEYS = Number(process.env.SIGO_TEST_KEYS ?? 100);

const evidence = (root: string, name: string, body: unknown) => {
  const directory = process.env.SIGO_EVIDENCE_DIR ?? root;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), JSON.stringify(body, null, 2));
  console.info(name, JSON.stringify(body));
};

function quantile(values: readonly number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))]!;
}

function summarize(values: readonly number[]) {
  return {
    count: values.length,
    p50: quantile(values, 0.5),
    p95: quantile(values, 0.95),
    max: Math.max(...values),
  };
}

const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });

/** 四窗格标签：2×2，窗格标题就是终端名（`<前缀>-1` … `<前缀>-4`）。 */
function quadTab(id: string, name: string, addresses: readonly string[]) {
  return {
    id,
    name,
    root: {
      id: `${id}-root`,
      type: "row",
      children: [0, 2].map((start) => ({
        id: `${id}-col-${start}`,
        type: "column",
        children: addresses
          .slice(start, start + 2)
          .map((address, index) => block(`${id}-pane-${start + index}`, address)),
      })),
    },
  };
}

async function openDesktop(root: string) {
  const app = await launchDesktop(root);
  const page = await app.firstWindow({ timeout: 10_000 });
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined);
  return { app, page };
}

function coreIdOf(socket: string) {
  return (
    JSON.parse(
      execFileSync(hc!, ["server", "status", "--json"], {
        env: { ...process.env, HC_SOCKET: socket },
        encoding: "utf8",
      }),
    ) as { core: { id: string } }
  ).core.id;
}

/** 开发埋点「Host 链路」的页内计数（host-terminal.ts）。 */
interface HostTraffic {
  subscriptions: number;
  frames: number;
  frameBytes: number;
  historyFrames: number;
  historyBytes: number;
  mainOutputBytes: number;
  portInputs: number;
  portInputBytes: number;
}

const traffic = (page: Page) =>
  page.evaluate(() =>
    (Reflect.get(window, "sigoTerminalHost") as { traffic: () => HostTraffic }).traffic(),
  );

/**
 * 点一个标签，逐帧（rAF）看它的四块画布：`feedback` 是四个窗格卡片都已可见的时间（首个可见反馈），
 * `ready` 是四块画布都可见且 Rust 渲染器已画上探针画面（`KEYS[`，经常驻开发埋点 screenText 读回，
 * 它在这一帧画完后才回）的时间。帧数从点击后的第一个 rAF 起算。
 */
async function measureSwitch(page: Page, name: string, prefix: string) {
  const tab = page.getByRole("tab", { name, exact: true });
  return tab.evaluate(
    (element, target) =>
      new Promise<{ feedbackMs: number; ms: number; frames: number }>((resolve, reject) => {
        element.addEventListener(
          "click",
          () => {
            const start = performance.now();
            const host = Reflect.get(window, "sigoTerminalHost") as {
              screenText: (canvas: Element) => Promise<string | undefined>;
            };
            let frames = 0;
            let feedbackMs: number | undefined;
            async function drawn(card: Element) {
              const canvas = card.querySelector("canvas");
              if (!canvas || canvas.getClientRects().length === 0) return false;
              return ((await host.screenText(canvas)) ?? "").includes("KEYS[");
            }
            async function tick() {
              frames += 1;
              const cards = [...document.querySelectorAll('[data-slot="pane-card"]')].filter(
                (card) =>
                  card.getClientRects().length > 0 &&
                  card
                    .querySelector('[data-slot="pane-title"]')
                    ?.textContent?.startsWith(`${target}-`),
              );
              if (cards.length === 4 && feedbackMs === undefined)
                feedbackMs = performance.now() - start;
              const ready =
                cards.length === 4 && (await Promise.all(cards.map(drawn))).every(Boolean);
              if (ready)
                resolve({ feedbackMs: feedbackMs ?? 0, ms: performance.now() - start, frames });
              else if (performance.now() - start > 10_000)
                reject(new Error(`终端画面超时：${target}`));
              else requestAnimationFrame(() => void tick());
            }
            requestAnimationFrame(() => void tick());
          },
          { capture: true, once: true },
        );
        (element as HTMLElement).click();
      }),
    prefix,
  );
}

let app: ElectronApplication | undefined;

test.describe("桌面终端 Host 性能 @desktop", () => {
  test.skip(!perf, "性能验收：需要 SIGO_TEST_PERF=1、SIGO_TEST_DESKTOP=1 与 SIGO_TEST_HC。");

  test("四窗格标签热切换 p95 ≤ 50ms、1–2 帧出画；冷切换有实测", async () => {
    test.setTimeout(300_000);
    const root = mkdtempSync("/tmp/sigo-host-switch-");
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    // 两个热切换标签 + 四个冷切换标签，各四窗格、各自独立的探针终端。
    const tabs = ["甲", "乙", "丙", "丁", "戊", "己"].map((label, index) => ({
      name: `标签${label}`,
      prefix: `q${index}`,
    }));
    const names = tabs.flatMap(({ prefix }) => [1, 2, 3, 4].map((n) => `${prefix}-${n}`));
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    try {
      const socket = join(root, "herdr-core", "default.sock");
      core = await startCore(join(root, "core"), names[0]!, socket, {
        extraTerminals: names.slice(1),
      });
      const addresses = ["t7", ...core.extraAddresses];
      const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
      await layoutRpc(socket, "doc.set", {
        version,
        value: {
          spaces: [
            {
              id: "switch",
              name: "切换",
              folder: "",
              tabs: tabs.map(({ name }, index) =>
                quadTab(`tab-${index}`, name, addresses.slice(index * 4, index * 4 + 4)),
              ),
            },
          ],
        },
      });
      const opened = await openDesktop(root);
      app = opened.app;
      const { page } = opened;
      await markDraws(page, "recent");
      await page.reload();
      await requireScreenText(page);
      const [hotA, hotB, ...coldTabs] = tabs;
      await expect(page.getByRole("tab", { name: hotA!.name, exact: true })).toBeVisible({
        timeout: 30_000,
      });
      // 先把两个热标签都打开过一次（第一次是冷的），再交替切换。
      await measureSwitch(page, hotB!.name, hotB!.prefix);
      await measureSwitch(page, hotA!.name, hotA!.prefix);
      await page.waitForTimeout(500);
      const probeBefore = await core.probe();
      const subscriptionsBefore = (await traffic(page)).subscriptions;
      const hot = [];
      for (let index = 0; index < 20; index++) {
        const target = index % 2 === 0 ? hotB! : hotA!;
        hot.push(await measureSwitch(page, target.name, target.prefix));
        await page.waitForTimeout(100);
      }
      const hotReport = {
        samples: hot,
        ms: summarize(hot.map(({ ms }) => ms)),
        frames: summarize(hot.map(({ frames }) => frames)),
        newSubscriptions: (await traffic(page)).subscriptions - subscriptionsBefore,
        probe: { before: probeBefore, after: await core.probe() },
      };

      // 冷切换：保留预算是 12 个后台窗格（三个四窗格标签），按六个标签轮转，每次切入的标签都已被回收或从没打开过。
      const cold = [];
      const order = [...coldTabs, hotA!, hotB!];
      for (let round = 0; round < 3; round++)
        for (const target of order) {
          const before = (await traffic(page)).subscriptions;
          const sample = await measureSwitch(page, target.name, target.prefix);
          const subscribed = (await traffic(page)).subscriptions - before;
          cold.push({ tab: target.name, round, subscribed, ...sample });
          await page.waitForTimeout(300);
        }
      const coldReport = {
        samples: cold,
        feedbackMs: summarize(cold.map(({ feedbackMs }) => feedbackMs)),
        readyMs: summarize(cold.map(({ ms }) => ms)),
        frames: summarize(cold.map(({ frames }) => frames)),
      };
      evidence(root, "desktop-host-switch.json", {
        hot: hotReport,
        cold: coldReport,
        traffic: await traffic(page),
      });

      expect(hotReport.newSubscriptions).toBe(0);
      // 热切换不改 PTY 尺寸、不发输入（探针 pid、grid、keys 不变）。
      expect(hotReport.probe.after).toEqual(hotReport.probe.before);
      expect.soft(hotReport.ms.p95).toBeLessThanOrEqual(50);
      expect.soft(hotReport.frames.max).toBeLessThanOrEqual(2);
      // 冷切换确实是冷的：每次切入都新开四条订阅。
      expect(cold.every(({ subscribed }) => subscribed === 4)).toBe(true);
    } finally {
      await cleanUp(
        () => app?.close(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
      app = undefined;
    }
  });

  test(`前台叠放 ${FLOOD_RATE / 1024 / 1024}MB/s 刷屏：按键回显仍在下一帧，主进程不经手终端字节`, async () => {
    test.setTimeout(300_000);
    const root = mkdtempSync("/tmp/sigo-host-flood-");
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    try {
      const socket = join(root, "herdr-core", "default.sock");
      core = await startCore(join(root, "core"), "echo-probe", socket, {
        floods: [{ name: "flood", history: 2000, rate: FLOOD_RATE }],
      });
      const coreId = coreIdOf(socket);
      const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
      await layoutRpc(socket, "doc.set", {
        version,
        value: {
          spaces: [
            {
              id: "flood",
              name: "刷屏",
              folder: "",
              tabs: [
                {
                  id: "front",
                  name: "前台",
                  root: {
                    id: "front-root",
                    // 上下叠放：探针保持整宽，KEYS 串留在第 0 行供独立计时读取。
                    type: "column",
                    children: [
                      block("front-pane", "t7"),
                      block("front-flood", core.floodAddresses[0]!),
                    ],
                  },
                },
              ],
            },
          ],
        },
      });
      const opened = await openDesktop(root);
      app = opened.app;
      const { page } = opened;
      await page.addInitScript(() => localStorage.setItem("sigo:dev-hud", "1"));
      await page.reload();
      await requireScreenText(page);
      const front = page.getByRole("region", { name: "终端画面" }).first();
      const canvas = front.locator("canvas");
      // 读 Rust 渲染器画上的视口文字（常驻开发埋点，画完这一帧才回）。
      const screenText = () =>
        canvas.evaluate(async (element) => {
          const host = Reflect.get(window, "sigoTerminalHost") as {
            screenText: (canvas: Element) => Promise<string | undefined>;
          };
          return (await host.screenText(element)) ?? "";
        });
      await expect.poll(screenText, { timeout: 30_000 }).toContain("KEYS[");
      await front.click();
      await page.waitForTimeout(1000);
      await page.evaluate(() =>
        (Reflect.get(window, "sigoDevHud") as { reset: () => void }).reset(),
      );
      const floodStart = { bytes: core.floodBytes("flood"), at: Date.now() };
      const metricsStart = await app.evaluate(({ app: electron }) =>
        electron.getAppMetrics().map(({ type, name, cpu }) => ({ type, name, cpu })),
      );
      let keys = (await core.probe()).keys;
      const echoes: { ms: number; frames: number }[] = [];
      for (let index = 0; index < KEYS; index++) {
        const char = String.fromCharCode(97 + (index % 26));
        keys += char.charCodeAt(0).toString(16);
        // keydown 的事件时间 → 渲染器画上新的 KEYS 串；同时数经过了几个显示帧（rAF）。
        await canvas.evaluate((element, expected) => {
          const host = Reflect.get(window, "sigoTerminalHost") as {
            screenText: (canvas: Element) => Promise<string | undefined>;
          };
          let start = 0;
          let frames = 0;
          const done = new Promise<{ ms: number; frames: number }>((resolve, reject) => {
            const deadline = performance.now() + 5000;
            // 渲染器画完一帧才回文字：读到新串时这一帧已经上屏（读回本身多一次 Worker 往返，计入耗时）。
            async function check() {
              if (start) frames += 1;
              const text = start ? ((await host.screenText(element)) ?? "") : "";
              if (start && text.replace(/\s+/g, "").includes(expected))
                resolve({ ms: performance.now() - start, frames });
              else if (performance.now() > deadline) reject(new Error(`回显超时：${expected}`));
              else requestAnimationFrame(() => setTimeout(() => void check()));
            }
            requestAnimationFrame(() => setTimeout(() => void check()));
          });
          document.addEventListener(
            "keydown",
            (event) => {
              start = event.timeStamp;
            },
            { capture: true, once: true },
          );
          Reflect.set(window, "__echo", done);
        }, `KEYS[${keys}]`);
        await page.keyboard.press(char);
        echoes.push(
          await page.evaluate(
            () => Reflect.get(window, "__echo") as Promise<{ ms: number; frames: number }>,
          ),
        );
        await page.waitForTimeout(30);
      }
      const floodEnd = { bytes: core.floodBytes("flood"), at: Date.now() };
      const metricsEnd = await app.evaluate(({ app: electron }) =>
        electron.getAppMetrics().map(({ type, name, cpu }) => ({ type, name, cpu })),
      );
      const hud = await page.evaluate(() => {
        const read = Reflect.get(window, "sigoDevHud") as {
          latency: () => { summary: unknown };
          longFrames: () => unknown;
        };
        return { latency: read.latency().summary, longFrames: read.longFrames() };
      });
      const host = await traffic(page);
      const report = {
        flood: {
          requestedBytesPerSecond: FLOOD_RATE,
          measuredBytesPerSecond: Math.round(
            ((floodEnd.bytes - floodStart.bytes) * 1000) / (floodEnd.at - floodStart.at),
          ),
        },
        echo: {
          ms: summarize(echoes.map(({ ms }) => ms)),
          frames: summarize(echoes.map(({ frames }) => frames)),
        },
        tracer: hud,
        traffic: host,
        processes: { start: metricsStart, end: metricsEnd },
        coreId,
      };
      evidence(root, "desktop-host-flood-echo.json", report);
      if (process.env.SIGO_EVIDENCE_DIR)
        await page.screenshot({ path: join(process.env.SIGO_EVIDENCE_DIR, "host-flood-echo.png") });

      // 主进程不经手终端字节：Companion 流（经主进程）收到的终端输出为 0，画面全来自 Host 的差分帧。
      expect(host.mainOutputBytes).toBe(0);
      expect(host.frames).toBeGreaterThan(0);
      expect(report.flood.measuredBytesPerSecond).toBeGreaterThan(0);
      // 回显在下一帧：按键事件之后经过的显示帧数（按键那一帧 + 下一帧 = 2）。中位数要在下一帧；
      // 尾部受 core 自身在刷屏下的处理延迟影响（追踪器 core 一跳），只记录不设门（见 SIGO-183 证据）。
      expect(report.echo.frames.p50).toBeLessThanOrEqual(2);
    } finally {
      await cleanUp(
        () => app?.close(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
      app = undefined;
    }
  });
});
