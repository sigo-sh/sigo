import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";

// SIGO-180 验收：终端 Host 开关打开时，按键经 MessagePort 直达 Host、写进 core。
// 用 SIGO-176 的按键延迟追踪（开发面板开关）分两组量：
// - 持续按键：已持有输入权时连按 KEYS 次——「本机按键到 core 写入」（send → core）p99 ≤ 2ms；
// - 第一次按键：每轮先让同一页面的另一条查看流委托接管（窗格随即放开 Host 的通道），再按一次键，
//   这次按键要「接管 + 按键」连着发——它的端到端延迟应与持续按键同一分布，send → core 也不多等一次往返。
// 数值依赖机器负载，只在 SIGO_TEST_PERF=1 跑：
//   SIGO_TEST_PERF=1 SIGO_TEST_DESKTOP=1 SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test \
//     --config tooling/tests/playwright.config.ts host-input-latency --project desktop
// 报告写进 SIGO_EVIDENCE_DIR（默认测试根目录）下的 JSON。

const hc = process.env.SIGO_TEST_HC;
const perf =
  process.env.SIGO_TEST_PERF === "1" && process.env.SIGO_TEST_DESKTOP === "1" && Boolean(hc);
const KEYS = Number(process.env.SIGO_TEST_KEYS ?? 200);
const FIRST_KEYS = Number(process.env.SIGO_TEST_FIRST_KEYS ?? 40);

interface Sample {
  path: "local" | "relay";
  hops: Record<string, number>;
  total: number;
}

function quantile(values: readonly number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))] ?? NaN;
}

function distribution(values: readonly number[]) {
  return {
    count: values.length,
    p50: quantile(values, 0.5),
    p95: quantile(values, 0.95),
    p99: quantile(values, 0.99),
    max: Math.max(...values),
  };
}

function describe(samples: readonly Sample[]) {
  return {
    total: distribution(samples.map(({ total }) => total)),
    uplink: distribution(samples.map(({ hops }) => hops.uplink ?? NaN)),
    core: distribution(samples.map(({ hops }) => hops.core ?? NaN)),
    paint: distribution(samples.map(({ hops }) => hops.paint ?? NaN)),
  };
}

const samples = (page: Page) =>
  page.evaluate(
    () =>
      (Reflect.get(window, "sigoDevHud") as { latency: () => { samples: Sample[] } }).latency()
        .samples,
  );

/** 按一个键，等追踪器多出这次的样本（core 回执可能晚于画面）。 */
async function pressAndSample(page: Page, key: string) {
  const before = (await samples(page)).length;
  await page.keyboard.press(key);
  await expect.poll(async () => (await samples(page)).length).toBe(before + 1);
  return (await samples(page)).at(-1)!;
}

/**
 * 同一页面另开一条查看流并委托接管：Companion 推进代次，窗格看到「别处在操作」并放开 Host 的通道。
 * 返回时已拿到回执；流留着，直到窗格的下一次按键把它收回。
 */
function rivalTake(page: Page, reference: { environmentId: string; coreId: string }) {
  return page.evaluate(async ({ environmentId, coreId }) => {
    const previous = Reflect.get(window, "__rival") as AbortController | undefined;
    previous?.abort();
    const controller = new AbortController();
    Reflect.set(window, "__rival", controller);
    const response = await fetch("/api/observe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference: { environmentId, coreId, address: "t7" }, output: false }),
      signal: controller.signal,
    });
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    let control: { streamId: string; generation: string } | undefined;
    while (!control) {
      const { value, done } = await reader.read();
      if (done) throw new Error("查看流提前结束");
      buffer += value;
      for (const line of buffer.split("\n").slice(0, -1)) {
        const event = JSON.parse(line) as { kind: string; streamId: string; generation: string };
        if (event.kind === "control") control = event;
      }
      buffer = buffer.slice(buffer.lastIndexOf("\n") + 1);
    }
    const take = await fetch("/api/terminal/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...control, grid: { cols: 80, rows: 24 }, delegated: true }),
    });
    if (!take.ok) throw new Error(`委托接管失败：${take.status}`);
    // 读掉之后的事件，免得流积压。
    void (async () => {
      while (!(await reader.read().catch(() => ({ done: true }))).done);
    })();
  }, reference);
}

test("终端 Host：持续按键 send→core p99 ≤ 2ms，第一次按键与之同一分布 @desktop", async () => {
  test.skip(!perf, "性能验收：需要 SIGO_TEST_PERF=1、SIGO_TEST_DESKTOP=1 与 SIGO_TEST_HC。");
  test.setTimeout(300_000);
  const root = mkdtempSync("/tmp/sigo-host-input-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  try {
    const socket = join(root, "herdr-core", "default.sock");
    core = await startCore(join(root, "core"), "echo-probe", socket);
    const coreId = (
      JSON.parse(
        execFileSync(hc!, ["server", "status", "--json"], {
          env: { ...process.env, HC_SOCKET: socket },
          encoding: "utf8",
        }),
      ) as { core: { id: string } }
    ).core.id;
    const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
    await layoutRpc(socket, "doc.set", {
      version,
      value: {
        spaces: [
          {
            id: "latency",
            name: "延迟",
            folder: "",
            tabs: [
              {
                id: "front",
                name: "前台",
                root: { id: "pane", type: "block", content: { terminal: "t7" } },
              },
            ],
          },
        ],
      },
    });
    app = await launchDesktop(root);
    const page = await app.firstWindow({ timeout: 10_000 });
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined);
    await page.evaluate(() => {
      localStorage.setItem("sigo:dev-hud", "1");
      localStorage.setItem("sigo:debug:terminal-host", "on");
    });
    await page.reload();
    const environmentId = await page.evaluate(
      () =>
        document.querySelector<HTMLMetaElement>('meta[name="sigo-local-environment"]')?.content ??
        "",
    );
    /** 一轮测量：持续按键 KEYS 次，再做 FIRST_KEYS 次「先被别处接管、再按一次」。 */
    async function measure() {
      const front = page.getByRole("region", { name: "终端画面" }).first();
      await expect(front).toBeVisible({ timeout: 30_000 });
      await front.click();
      await page.waitForTimeout(500);
      await page.evaluate(() =>
        (Reflect.get(window, "sigoDevHud") as { reset: () => void }).reset(),
      );
      const steady: Sample[] = [];
      for (let index = 0; index < KEYS; index++)
        steady.push(await pressAndSample(page, String.fromCharCode(97 + (index % 26))));
      const first: Sample[] = [];
      for (let index = 0; index < FIRST_KEYS; index++) {
        await rivalTake(page, { environmentId, coreId });
        // 控制事件经本机流推到窗格（亚毫秒级），留一点余量再按。
        await page.waitForTimeout(150);
        first.push(await pressAndSample(page, String.fromCharCode(97 + (index % 26))));
        await page.waitForTimeout(50);
      }
      return { steady, first };
    }

    // 开关打开：按键经端口直达 Host。
    const keysBefore = (await core.probe()).keys.length / 2;
    const host = await measure();
    const keysAfterHost = (await core.probe()).keys.length / 2;
    const traffic = await page.evaluate(() =>
      (
        Reflect.get(window, "sigoTerminalHost") as { traffic: () => Record<string, number> }
      ).traffic(),
    );
    // 对照：开关关闭，同一台机器、同一个探针走 Companion 的 HTTP 输入（改造前的路径）。
    await page.evaluate(() => localStorage.removeItem("sigo:debug:terminal-host"));
    await page.reload();
    const http = await measure();
    const report = {
      host: { steady: describe(host.steady), first: describe(host.first) },
      http: { steady: describe(http.steady), first: describe(http.first) },
      paths: [...new Set([...host.steady, ...host.first, ...http.steady].map(({ path }) => path))],
      hostKeysDelivered: keysAfterHost - keysBefore,
      traffic,
    };
    const directory = process.env.SIGO_EVIDENCE_DIR ?? root;
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "host-input-latency.json"), JSON.stringify(report, null, 2));
    console.info("host-input-latency", JSON.stringify(report));

    expect(report.paths).toEqual(["local"]);
    // Host 路径：每次按键都到了 core（探针收到的字节数 = 按键数），都经端口。
    expect(report.hostKeysDelivered).toBe(KEYS + FIRST_KEYS);
    expect(traffic.portInputs).toBe(KEYS + FIRST_KEYS);
    // 本机按键到 core 写入 p99 ≤ 2ms。
    expect(report.host.steady.uplink.p99).toBeLessThanOrEqual(2);
    // 第一次按键不多等 Companion 的接管往返：send → core 中位数在 2ms 内（只多 core 回 attach 的那一下），
    // 端到端中位数快于改造前同一场景（那时先等 HTTP 接管回执，再发 HTTP 输入）。
    expect(report.host.first.uplink.p50).toBeLessThanOrEqual(2);
    expect(report.host.first.total.p50).toBeLessThan(report.http.first.total.p50);
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
