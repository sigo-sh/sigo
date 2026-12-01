import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { z } from "zod";

import { markRowZero, requireScreenText, rowZero } from "./canvas-probes.ts";
import { layoutRpc, startCore } from "./core-fixture.ts";
import { startLinkedEnvironment } from "./linked-environment.ts";
import { startLink } from "./throttled-link.ts";

// SIGO-189 验收：经中继打开电脑时，终端画面由 Companion 内嵌的 Rust Host 推屏幕差分（压缩、按往返与积压控制在途
// 字节）。在 Companion 与中继之间插一个模拟链路：单向 50ms（往返 100ms）、Companion 上行限速 RATE 字节/秒。
// - 前台叠放刷屏：中继下行流量不超过链路能力（有上界），同屏另一个终端的按键回显仍可交互；
// - 刷屏终端退到后台标签：它的订阅暂停，中继流量回落到接近 0。
// 数值依赖机器负载，只在 SIGO_TEST_PERF=1 跑：
//   SIGO_TEST_PERF=1 SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test \
//     --config tooling/tests/playwright.config.ts relay-host-throttle --project web
// 报告写进 SIGO_EVIDENCE_DIR（默认测试根目录）下的 JSON。

const hc = process.env.SIGO_TEST_HC;
const perf = process.env.SIGO_TEST_PERF === "1" && Boolean(hc);
const ONE_WAY_MS = Number(process.env.SIGO_TEST_ONE_WAY_MS ?? 50);
const RATE = Number(process.env.SIGO_TEST_LINK_RATE ?? 256 * 1024);
const FLOOD_RATE = Number(process.env.SIGO_TEST_FLOOD_RATE ?? 4 * 1024 * 1024);
const KEYS = Number(process.env.SIGO_TEST_KEYS ?? 30);
const WINDOW_MS = 10_000;
const TAB_COUNT = 30;

const evidence = (root: string, name: string, body: unknown) => {
  const directory = process.env.SIGO_EVIDENCE_DIR ?? root;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), JSON.stringify(body, null, 2));
  console.info(name, JSON.stringify(body));
};

function quantile(values: readonly number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))] ?? 0;
}

const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });

test.skip(!perf, "性能验收：需要 SIGO_TEST_PERF=1 与 SIGO_TEST_HC。");

test(`30 个中继标签往返：往返 ${ONE_WAY_MS * 2}ms、限速 ${RATE / 1024} KiB/s：刷屏终端的中继流量有上界，前台终端仍可交互`, async ({
  page,
  browser,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "需要 Chromium 的 RSS 和 JS 堆观测。");
  test.setTimeout(300_000);
  const root = mkdtempSync("/tmp/sigo-relay-throttle-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: Awaited<ReturnType<typeof startLinkedEnvironment>> | undefined;
  let link: Awaited<ReturnType<typeof startLink>> | undefined;
  try {
    const socket = join(root, "core.sock");
    core = await startCore(join(root, "core"), "echo-probe", socket, {
      floods: [{ name: "flood", history: 500, rate: FLOOD_RATE }],
      extraTerminals: Array.from({ length: TAB_COUNT - 2 }, (_, index) => `cycle-${index + 1}`),
    });
    const flood = core.floodAddresses[0];
    if (!flood) throw new Error("没有刷屏终端");
    const cycling = core.extraAddresses.map((address, index) => ({
      name: `轮换 ${index + 1}`,
      id: `cycling-${index + 1}`,
      root: block(`cycling-pane-${index + 1}`, address),
    }));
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
                  type: "column",
                  children: [block("front-pane", "t7"), block("front-flood", flood)],
                },
              },
              { id: "quiet", name: "安静", root: block("quiet-pane", "t7") },
              ...cycling,
            ],
          },
        ],
      },
    });
    linked = await startLinkedEnvironment({ browser, root, coreSocket: socket });
    const service = new URL(linked.target.service);
    link = await startLink(
      { host: service.hostname, port: Number(service.port) },
      ONE_WAY_MS,
      RATE,
    );
    // Companion 改经模拟链路接入中继（浏览器到中继不变）。
    linked.env.SIGO_RELAY_ORIGIN = link.origin;
    await linked.restartCompanion();

    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning")
        console.info("页面", message.type(), message.text());
    });
    await markRowZero(page);
    await linked.signIn(page);
    await page.goto(linked.remoteHref);
    await requireScreenText(page);
    // 只有一个 Space：打开电脑即落在它上面。
    await linked.confirmDevices(page);
    const front = page.getByRole("region", { name: "终端画面" }).first();
    const canvas = front.locator("canvas").first();
    await expect.poll(() => rowZero(canvas), { timeout: 60_000 }).toContain("KEYS[");
    // 聚焦终端画面后按 Enter 进入终端输入。
    await front.press("Enter");
    await page.waitForTimeout(3000);
    console.info("前台窗格已出画，开始量");

    // 一、前台叠放刷屏：量中继下行（Companion → 中继）与按键回显。
    const traffic = () =>
      page.evaluate(() =>
        (
          Reflect.get(window, "sigoTerminalHost") as {
            traffic: () => {
              frames: number;
              frameBytes: number;
              historyBytes: number;
              subscriptions: number;
              activeSubscriptions: number;
            };
          }
        ).traffic(),
      );
    const held = core.probeExtra && (await core.probeExtra(cycling.length - 1));
    const last = cycling.at(-1)!;
    await page.getByRole("tab", { name: last.name, exact: true }).hover();
    await expect(
      page.locator(`[data-scene-tab="${last.id}"][hidden]:not([data-scene-prewarm])`),
    ).toHaveCount(1, {
      timeout: 20000,
    });
    const hovered = core.probeExtra && (await core.probeExtra(cycling.length - 1));
    expect(hovered?.grid).toEqual(held?.grid);
    expect(hovered?.keys).toBe(held?.keys);
    const prior = cycling.at(-2)!;
    await page.getByRole("tab", { name: last.name, exact: true }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("tab", { name: prior.name, exact: true })).toBeFocused();
    await expect(
      page.locator(`[data-scene-tab="${prior.id}"][hidden]:not([data-scene-prewarm])`),
    ).toHaveCount(1, {
      timeout: 20000,
    });
    await front.press("Enter");
    const pageStart = await traffic();
    const floodStart = { bytes: core.floodBytes("flood"), at: Date.now() };
    const windowStart = Date.now();
    let keys = (await core.probe()).keys;
    const echoes: number[] = [];
    const deliveries: number[] = [];
    for (let index = 0; index < KEYS; index++) {
      const char = String.fromCharCode(97 + (index % 26));
      keys += char.charCodeAt(0).toString(16);
      const started = Date.now();
      await page.keyboard.type(char);
      const probe = core;
      const expected = keys;
      await expect.poll(async () => (await probe.probe()).keys, { timeout: 15_000 }).toBe(expected);
      deliveries.push(Date.now() - started);
      await expect.poll(() => rowZero(canvas), { timeout: 15_000 }).toContain(`KEYS[${keys}]`);
      echoes.push(Date.now() - started);
      await page.waitForTimeout(200);
    }
    const remaining = WINDOW_MS - (Date.now() - windowStart);
    if (remaining > 0) await page.waitForTimeout(remaining);
    const windowEnd = Date.now();
    const floodEnd = { bytes: core.floodBytes("flood"), at: Date.now() };
    const foreground = link.traffic(windowStart, windowEnd);
    const pageEnd = await traffic();
    const decoded = {
      frames: pageEnd.frames - pageStart.frames,
      bytes:
        pageEnd.frameBytes + pageEnd.historyBytes - pageStart.frameBytes - pageStart.historyBytes,
    };
    console.info("前台量完", JSON.stringify(foreground));

    // 逐个点击 28 个独立 PTY，再反序返回，连同前台与安静标签共 30 个。
    const resourceSamples: {
      phase: string;
      at: number;
      host: Awaited<ReturnType<typeof traffic>>;
      memory: Awaited<ReturnType<typeof sampleMemory>>;
      ledger: {
        panes: number;
        backingBytes: number;
        reservedPaneBytes: number;
        prewarmDecodedBytes: number;
      };
    }[] = [];
    const markResources = async (phase: string) => {
      resourceSamples.push({
        phase,
        at: Date.now(),
        host: await traffic(),
        memory: await sampleMemory(page, browser),
        ledger: z
          .object({
            panes: z.number(),
            backingBytes: z.number(),
            reservedPaneBytes: z.number(),
            prewarmDecodedBytes: z.number(),
          })
          .parse(
            await page.evaluate(() =>
              Reflect.get(window, "sigoTerminalHost").windowSceneResources(
                document.querySelector(".workbench-shell"),
              ),
            ),
          ),
      });
    };
    await markResources("前台刷屏");
    const cycleStarted = Date.now();
    for (const [index, tab] of [...cycling, ...cycling.slice(0, -1).toReversed()].entries()) {
      const button = page.getByRole("tab", { name: tab.name, exact: true });
      await button.click();
      await expect(button).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
      const target = page.locator(`[data-scene-tab="${tab.id}"]:not([hidden]) canvas`);
      await expect.poll(() => rowZero(target.first()), { timeout: 20_000 }).toContain("KEYS[");
      if ((index + 1) % 7 === 0) await markResources(`第 ${index + 1} 次切换`);
    }
    const cycleEnded = Date.now();
    await markResources("往返完成");

    // 二、刷屏终端退到后台标签：订阅暂停，中继流量回落。
    await page.getByRole("tab", { name: /安静/ }).click();
    await page.waitForTimeout(2000);
    const quietStart = Date.now();
    await page.waitForTimeout(5000);
    const background = link.traffic(quietStart, Date.now());
    await markResources("安静稳态");

    const rss = resourceSamples.map(({ memory }) =>
      memory.processes.reduce((sum, process) => sum + (process.rssKiB ?? 0), 0),
    );
    expect(
      Math.max(...resourceSamples.map(({ host }) => host.activeSubscriptions)),
    ).toBeLessThanOrEqual(10);
    expect(
      resourceSamples.every(
        ({ ledger }) => ledger.backingBytes + ledger.reservedPaneBytes <= 512 * 1024 * 1024,
      ),
    ).toBe(true);
    // Chromium 工作集另含渲染器、GPU 共享页和浏览器私有分配，基线峰值约 557 MiB。
    expect(Math.max(...rss)).toBeLessThan(1024 * 1024);
    expect(rss.at(-1)!).toBeLessThan(rss[0]! + 256 * 1024);
    const report = {
      hovered: { before: held, after: hovered },
      link: { oneWayMs: ONE_WAY_MS, rttMs: ONE_WAY_MS * 2, rateBytesPerSecond: RATE },
      flood: {
        targetBytesPerSecond: FLOOD_RATE,
        measuredBytesPerSecond: Math.round(
          ((floodEnd.bytes - floodStart.bytes) * 1000) / (floodEnd.at - floodStart.at),
        ),
      },
      relayDownstream: {
        foreground,
        background,
        switching: link.traffic(cycleStarted, cycleEnded),
      },
      tabs: TAB_COUNT,
      resourceSamples,
      /** 前台窗口里页面解出的差分帧（解压后的帧字节）。 */
      decodedForeground: decoded,
      foregroundSubscriptionOpens: pageEnd.subscriptions - pageStart.subscriptions,
      input: {
        keys: KEYS,
        deliveredMs: {
          p50: quantile(deliveries, 0.5),
          p95: quantile(deliveries, 0.95),
          max: Math.max(...deliveries),
        },
        echoMs: {
          p50: quantile(echoes, 0.5),
          p95: quantile(echoes, 0.95),
          max: Math.max(...echoes),
        },
      },
    };
    evidence(root, `relay-30-tabs-${RATE}.json`, report);
    if (process.env.SIGO_EVIDENCE_DIR)
      await page.screenshot({
        path: join(process.env.SIGO_EVIDENCE_DIR, `relay-30-tabs-${RATE}.png`),
      });
    // 上界：中继下行不超过链路能力（逐秒最多多出一个排队批次的抖动）。
    expect(foreground.bytesPerSecond).toBeLessThanOrEqual(RATE * 1.05);
    expect(foreground.bytes).toBeGreaterThan(0);
    // 刷屏远超链路：差分把它压到链路以内。
    expect(report.flood.measuredBytesPerSecond).toBeGreaterThan(RATE);
    // 后台：只剩心跳与零星帧。
    expect(background.bytesPerSecond).toBeLessThan(RATE / 20);
    // 连续按键期间不能因让路、恢复预热而逐键重开订阅。余量给切回前台时尚未挂上的近邻。
    expect(report.foregroundSubscriptionOpens).toBeLessThanOrEqual(3);
    // 前台仍可交互：回显中位数在 1 秒内。
    expect(report.input.echoMs.p50).toBeLessThan(1000);
  } catch (error) {
    console.info(
      "页面采样",
      await page
        .evaluate(() => ({
          host: Object.keys(Reflect.get(window, "sigoTerminalHost") ?? {}),
          panels: [...document.querySelectorAll(".workspace-tree")].map((panel) => [
            panel.getAttribute("data-scene-tab"),
            panel.getAttribute("data-scene-prewarm"),
            panel.querySelectorAll("canvas").length,
          ]),
          text: document.querySelector(".workbench-panes")?.textContent?.slice(0, 300),
        }))
        .catch(() => undefined),
    );
    throw error;
  } finally {
    await linked?.dispose().catch(() => undefined);
    await link?.close().catch(() => undefined);
    await core?.stop().catch(() => undefined);
    rmSync(root, { recursive: true, force: true });
  }
});

/** Chromium 进程工作集和主渲染页面 JS 堆，按原始 PID 记录。 */
async function sampleMemory(page: Page, browser: Browser) {
  const pageSession = await page.context().newCDPSession(page);
  const browserSession = await browser.newBrowserCDPSession();
  try {
    await pageSession.send("Performance.enable");
    const { metrics } = await pageSession.send("Performance.getMetrics");
    const jsHeapBytes = metrics.find(({ name }) => name === "JSHeapUsedSize")?.value ?? null;
    const { processInfo } = await browserSession.send("SystemInfo.getProcessInfo");
    const processes = processInfo.filter(({ type }) => type === "renderer" || type === "GPU");
    if (!processes.length) throw new Error("Chromium 没有报告渲染进程");
    const processList = execFileSync(
      "ps",
      ["-o", "pid=,rss=", "-p", processes.map(({ id }) => id).join(",")],
      { encoding: "utf8" },
    );
    const memory = new Map(
      processList
        .trim()
        .split("\n")
        .map((line) => {
          const [pid, rss] = line.trim().split(/\s+/).map(Number);
          return [pid, rss];
        }),
    );
    return {
      jsHeapBytes,
      processes: processes.map(({ type, id }) => ({
        type,
        pid: id,
        rssKiB: memory.get(id) ?? null,
      })),
    };
  } finally {
    await browserSession.detach();
    await pageSession.detach();
  }
}
