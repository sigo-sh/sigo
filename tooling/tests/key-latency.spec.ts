import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { markRowZero, rowZero } from "./canvas-probes.ts";
import { cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// SIGO-176：开发悬浮面板打开时，本机工作台对每次按键记 key → send → core → echo → paint 五个点位。
// 在隔离真实 core + 回显探针上打 200 次按键，读 `window.sigoDevHud` 的逐跳分布；同时用画布钩子独立量
// keydown 到画布出现新 KEYS 的时间，和追踪器的总延迟逐次对照。数值依赖机器负载，只在 SIGO_TEST_PERF=1 跑。
// 复跑：
//   SIGO_TEST_PERF=1 SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test \
//     --config tooling/tests/playwright.config.ts key-latency --project web
//   WebKit：加 SIGO_TEST_BROWSER_NAME=webkit；Electron：加 SIGO_TEST_DESKTOP=1 --project desktop。
// 报告写进 SIGO_EVIDENCE_DIR（默认测试根目录）下的 JSON。

const perf = process.env.SIGO_TEST_PERF === "1" && Boolean(process.env.SIGO_TEST_HC);
const KEYS = Number(process.env.SIGO_TEST_KEYS ?? 200);
/** 独立计时只看画布顶部约三行（canvas-probes）：探针的 KEYS 串超过这么多次按键就折出去了。 */
const INDEPENDENT_KEYS = 100;

const evidence = (root: string, name: string, body: unknown) => {
  const directory = process.env.SIGO_EVIDENCE_DIR ?? root;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), JSON.stringify(body, null, 2));
  console.info(name, JSON.stringify(body));
};

interface Sample {
  path: "local" | "relay";
  hops: Record<string, number>;
  total: number;
}

interface DevHudReport {
  summary: { count: number; maxSumError: number; hops: Record<string, unknown>; total: unknown };
  samples: Sample[];
}

const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });

/** 一个前台标签放探针；有刷屏终端时每四个一组放进后台标签。 */
async function writeLayout(socketPath: string, floods: readonly string[]) {
  const floodTabs = Array.from({ length: Math.ceil(floods.length / 4) }, (_, tab) => ({
    id: `flood-${tab}`,
    name: `刷屏 ${tab + 1}`,
    root: {
      id: `flood-${tab}-root`,
      type: "row",
      children: floods
        .slice(tab * 4, tab * 4 + 4)
        .map((address, index) => block(`flood-${tab}-${index}`, address)),
    },
  }));
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  await layoutRpc(socketPath, "doc.set", {
    version,
    value: {
      spaces: [
        {
          id: "latency",
          name: "延迟",
          folder: "",
          tabs: [{ id: "front", name: "前台", root: block("front-pane", "t7") }, ...floodTabs],
        },
      ],
    },
  });
}

/** 打开开发面板开关（页面加载时读一次）。 */
const enableHud = (page: Page) =>
  page.addInitScript(() => localStorage.setItem("sigo:dev-hud", "1"));

/**
 * 逐个按键：先挂好独立计时（keydown 的事件时间 → 画布第 0 行出现新的 KEYS），再按键，等追踪器
 * 多出一个样本。返回追踪器报告与独立计时。
 */
async function typeAndTrace(
  page: Page,
  count: number,
  probeKeys: () => Promise<string>,
  /** 面板截图的文件名后缀。 */
  shot: string,
) {
  const front = page.getByRole("region", { name: "终端画面" }).first();
  const canvas = front.locator("canvas");
  await expect.poll(() => rowZero(canvas), { timeout: 30_000 }).toContain("KEYS[");
  await front.click();
  await expect(page.getByRole("complementary", { name: "开发面板" })).toBeVisible();
  // 点击后接管完成再开始计：第一次按键不该替接管买单（接管本身另有用例）。
  await page.waitForTimeout(500);
  await page.evaluate(() => (Reflect.get(window, "sigoDevHud") as { reset: () => void }).reset());
  let keys = await probeKeys();
  const independent: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const char = String.fromCharCode(97 + (index % 26));
    keys += char.charCodeAt(0).toString(16);
    const timed = index < INDEPENDENT_KEYS;
    if (timed)
      await canvas.evaluate((element, expected) => {
        const text = Reflect.get(window, "__rowZero") as (canvas: HTMLCanvasElement) => string;
        let start = 0;
        const done = new Promise<number>((resolve, reject) => {
          const deadline = performance.now() + 5000;
          // 每帧在渲染步骤之后（rAF 回调全部跑完再进任务队列的 setTimeout）读画布：
          // 只在 rAF 里读会排在视图自己的绘制回调之前，固定晚一帧。
          function check() {
            if (
              start &&
              text(element as HTMLCanvasElement)
                .replace(/\s+/g, "")
                .includes(expected)
            )
              resolve(performance.now() - start);
            else if (performance.now() > deadline) reject(new Error(`回显超时：${expected}`));
            else requestAnimationFrame(() => setTimeout(check));
          }
          requestAnimationFrame(() => setTimeout(check));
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
    if (timed)
      independent.push(await page.evaluate(() => Reflect.get(window, "__echo") as Promise<number>));
    // 等追踪器把这次按键记完（core 回执可能晚于画面）。
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (Reflect.get(window, "sigoDevHud") as { latency: () => DevHudReport }).latency().summary
              .count,
        ),
      )
      .toBe(index + 1);
  }
  const report = await page.evaluate(() => {
    const hud = Reflect.get(window, "sigoDevHud") as {
      latency: () => DevHudReport;
      longFrames: () => unknown;
    };
    return { ...hud.latency(), longFrames: hud.longFrames() };
  });
  // 面板截图留证（开发者看到的样子）。
  if (process.env.SIGO_EVIDENCE_DIR)
    await page
      .getByRole("complementary", { name: "开发面板" })
      .screenshot({ path: join(process.env.SIGO_EVIDENCE_DIR, `dev-hud-${shot}.png`) });
  const diffs = independent.map((value, index) =>
    Math.abs(value - (report.samples[index]?.total ?? Number.NaN)),
  );
  return {
    keys: count,
    summary: report.summary,
    longFrames: report.longFrames,
    paths: [...new Set(report.samples.map(({ path }) => path))],
    /** 前 INDEPENDENT_KEYS 次按键：独立计时（rAF 轮询画布）及其与追踪器总延迟的逐次差。 */
    independent: {
      keys: independent.length,
      p50: quantile(independent, 0.5),
      p95: quantile(independent, 0.95),
      p99: quantile(independent, 0.99),
      maxDiffFromTrace: Math.max(...diffs),
      p95DiffFromTrace: quantile(diffs, 0.95),
    },
  };
}

function quantile(values: number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))]!;
}

function check(report: Awaited<ReturnType<typeof typeAndTrace>>) {
  expect(report.summary.count).toBe(report.keys);
  expect(report.paths).toEqual(["local"]);
  // 验收：各跳之和与端到端总延迟误差 ≤ 1ms。
  expect(report.summary.maxSumError).toBeLessThanOrEqual(1);
  expect(Object.keys(report.summary.hops).sort()).toEqual(["core", "input", "paint", "uplink"]);
  // 追踪器的 key → paint 与外部独立计时对得上（独立计时在渲染步骤之后读，略晚于 paint 点位）。
  expect.soft(report.independent.p95DiffFromTrace).toBeLessThanOrEqual(2);
}

test.describe("按键端到端延迟追踪 @key-latency", () => {
  test.skip(!perf, "性能验收：需要 SIGO_TEST_PERF=1 与 SIGO_TEST_HC。");

  for (const load of ["idle", "flood"] as const) {
    test(`${load === "idle" ? "空闲" : "后台刷屏"}：${KEYS} 次按键的逐跳分布与长帧`, async ({
      browser,
      browserName,
    }) => {
      test.setTimeout(240_000);
      const root = mkdtempSync(`/tmp/sigo-key-latency-${load}-`);
      const floods =
        load === "flood"
          ? Array.from({ length: 8 }, (_, index) => ({
              name: `f${index}`,
              history: 2000,
              rate: Number(process.env.SIGO_TEST_FLOOD_RATE ?? 32 * 1024),
            }))
          : [];
      let linked: LinkedEnvironment | undefined;
      let core: Awaited<ReturnType<typeof startCore>> | undefined;
      try {
        core = await startCore(join(root, "core"), "echo-probe", undefined, { floods });
        await writeLayout(core.socketPath, core.floodAddresses);
        linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await context.newPage();
        try {
          await enableHud(page);
          await markRowZero(page);
          await page.goto(await linked.signInLocal(page));
          const report = await typeAndTrace(
            page,
            KEYS,
            async () => (await core!.probe()).keys,
            `${load}-${browserName}`,
          );
          evidence(root, `key-latency-${load}-${browserName}.json`, {
            browser: browserName,
            load:
              load === "flood" ? { floods: floods.length, bytesPerSecond: floods[0]!.rate } : {},
            ...report,
          });
          check(report);
        } finally {
          await context.close();
        }
      } finally {
        await cleanUp(
          () => linked?.dispose(),
          () => core?.stop(),
          () => rmSync(root, { recursive: true, force: true }),
        );
      }
    });
  }

  test(`Electron：${KEYS} 次按键的逐跳分布 @desktop`, async () => {
    test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要图形会话。");
    test.setTimeout(240_000);
    const root = mkdtempSync("/tmp/sigo-key-latency-desk-");
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    try {
      core = await startCore(
        join(root, "core"),
        "echo-probe",
        join(root, "herdr-core", "default.sock"),
      );
      await writeLayout(core.socketPath, []);
      app = await launchDesktop(root);
      const page = await app.firstWindow({ timeout: 10_000 });
      await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined);
      await enableHud(page);
      await markRowZero(page);
      await page.reload();
      const report = await typeAndTrace(
        page,
        KEYS,
        async () => (await core!.probe()).keys,
        "idle-electron",
      );
      evidence(root, "key-latency-idle-electron.json", { browser: "electron", ...report });
      check(report);
    } finally {
      await cleanUp(
        () => app?.close(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });
});
