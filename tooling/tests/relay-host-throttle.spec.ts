import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, connect, type Server, type Socket } from "node:net";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { markRowZero, rowZero } from "./canvas-probes.ts";
import { layoutRpc, startCore } from "./core-fixture.ts";
import { startLinkedEnvironment } from "./linked-environment.ts";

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

/**
 * 模拟链路（TCP 代理）：两个方向各延迟 `oneWayMs`；客户端 → 目标方向（Companion → 中继，即屏幕差分的下行）
 * 另按 `rate` 字节/秒排队发送。记下这个方向每秒实际送出的字节。
 */
async function startLink(target: { host: string; port: number }, oneWayMs: number, rate: number) {
  const sockets = new Set<Socket>();
  const samples: { at: number; bytes: number }[] = [];
  let upFreeAt = 0;
  const server: Server = createServer((client) => {
    const upstream = connect(target.port, target.host);
    sockets.add(client).add(upstream);
    const pipe = (from: Socket, to: Socket, limited: boolean) => {
      // 每个方向一条按送达时刻排好的队列，只给队头挂定时器：字节顺序与 TCP 一致（各自挂定时器在亚毫秒级会乱序）。
      const queue: { at: number; chunk: Buffer | undefined }[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const drain = () => {
        timer = undefined;
        while (queue[0] && queue[0].at <= Date.now()) {
          const { chunk } = queue.shift()!;
          if (!chunk) to.end();
          else {
            if (limited) samples.push({ at: Date.now(), bytes: chunk.length });
            if (!to.destroyed) to.write(chunk);
          }
        }
        if (queue[0]) timer = setTimeout(drain, Math.max(queue[0].at - Date.now(), 0));
      };
      const enqueue = (at: number, chunk: Buffer | undefined) => {
        queue.push({ at: Math.max(at, queue.at(-1)?.at ?? 0), chunk });
        if (!timer) timer = setTimeout(drain, Math.max(queue[0]!.at - Date.now(), 0));
      };
      from.on("data", (chunk: Buffer) => {
        const now = Date.now();
        let at = now + oneWayMs;
        if (limited) {
          const start = Math.max(now, upFreeAt);
          upFreeAt = start + (chunk.length / rate) * 1000;
          at = upFreeAt + oneWayMs;
        }
        enqueue(at, chunk);
      });
      from.on("end", () => enqueue(Date.now() + oneWayMs, undefined));
      from.on("error", () => to.destroy());
    };
    pipe(client, upstream, true);
    pipe(upstream, client, false);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("代理没有端口");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    /** [from, to) 时间窗里这个方向送出的字节与逐秒字节。 */
    traffic(from: number, to: number) {
      const inWindow = samples.filter(({ at }) => at >= from && at < to);
      const perSecond: number[] = [];
      for (const { at, bytes } of inWindow) {
        const slot = Math.floor((at - from) / 1000);
        perSecond[slot] = (perSecond[slot] ?? 0) + bytes;
      }
      const total = inWindow.reduce((sum, { bytes }) => sum + bytes, 0);
      return {
        bytes: total,
        bytesPerSecond: Math.round((total * 1000) / (to - from)),
        maxSecond: perSecond.reduce((max, value) => Math.max(max, value ?? 0), 0),
      };
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });

test.skip(!perf, "性能验收：需要 SIGO_TEST_PERF=1 与 SIGO_TEST_HC。");

test(`往返 ${ONE_WAY_MS * 2}ms、限速 ${RATE / 1024} KiB/s：刷屏终端的中继流量有上界，前台终端仍可交互`, async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const root = mkdtempSync("/tmp/sigo-relay-throttle-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: Awaited<ReturnType<typeof startLinkedEnvironment>> | undefined;
  let link: Awaited<ReturnType<typeof startLink>> | undefined;
  try {
    const socket = join(root, "core.sock");
    core = await startCore(join(root, "core"), "echo-probe", socket, {
      floods: [{ name: "flood", history: 500, rate: FLOOD_RATE }],
    });
    const flood = core.floodAddresses[0];
    if (!flood) throw new Error("没有刷屏终端");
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
    // 只有一个 Space：打开电脑即落在它上面。
    await linked.confirmDevices(page);
    const front = page.getByRole("region", { name: "终端画面" }).first();
    const canvas = front.locator("canvas");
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
            traffic: () => { frames: number; frameBytes: number; historyBytes: number };
          }
        ).traffic(),
      );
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

    // 二、刷屏终端退到后台标签：订阅暂停，中继流量回落。
    await page.getByRole("tab", { name: /安静/ }).click();
    await page.waitForTimeout(2000);
    const quietStart = Date.now();
    await page.waitForTimeout(5000);
    const background = link.traffic(quietStart, Date.now());

    const report = {
      link: { oneWayMs: ONE_WAY_MS, rttMs: ONE_WAY_MS * 2, rateBytesPerSecond: RATE },
      flood: {
        targetBytesPerSecond: FLOOD_RATE,
        measuredBytesPerSecond: Math.round(
          ((floodEnd.bytes - floodStart.bytes) * 1000) / (floodEnd.at - floodStart.at),
        ),
      },
      relayDownstream: { foreground, background },
      /** 前台窗口里页面解出的差分帧（解压后的帧字节）。 */
      decodedForeground: decoded,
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
    evidence(root, `relay-host-throttle-${RATE}.json`, report);
    if (process.env.SIGO_EVIDENCE_DIR)
      await page.screenshot({
        path: join(process.env.SIGO_EVIDENCE_DIR, `relay-throttle-${RATE}.png`),
      });
    // 上界：中继下行不超过链路能力（逐秒最多多出一个排队批次的抖动）。
    expect(foreground.bytesPerSecond).toBeLessThanOrEqual(RATE * 1.05);
    expect(foreground.bytes).toBeGreaterThan(0);
    // 刷屏远超链路：差分把它压到链路以内。
    expect(report.flood.measuredBytesPerSecond).toBeGreaterThan(RATE);
    // 后台：只剩心跳与零星帧。
    expect(background.bytesPerSecond).toBeLessThan(RATE / 20);
    // 前台仍可交互：回显中位数在 1 秒内。
    expect(report.input.echoMs.p50).toBeLessThan(1000);
  } catch (error) {
    console.info("Companion 输出", linked?.companion.output());
    throw error;
  } finally {
    await linked?.dispose().catch(() => undefined);
    await link?.close().catch(() => undefined);
    await core?.stop().catch(() => undefined);
    rmSync(root, { recursive: true, force: true });
  }
});
